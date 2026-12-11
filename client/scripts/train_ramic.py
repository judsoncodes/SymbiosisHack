"""Train and evaluate a 30-minute double-trigger forecast on RAMIC-I v3."""

from __future__ import annotations

import argparse
from collections import defaultdict
import csv
from datetime import datetime, timedelta, timezone
from itertools import groupby
import json
import math
from pathlib import Path
import random
import sys

from train_ventilation import model_score, train_gradient_boosting


ROOT = Path(__file__).resolve().parents[2]
BIN = timedelta(minutes=10)
HISTORY_BINS = 3
FORECAST_BINS = 3
SIGNALS = ("resp_rate", "tidal_volume", "peak_press")
FEATURE_NAMES = (
    "Respiratory rate", "Tidal volume", "Peak airway pressure",
    "Respiratory rate change", "Tidal volume change", "Peak airway pressure change",
    "Recent double-trigger fraction",
)


def read_table(path, parse_time, columns):
    result = defaultdict(dict)
    with path.open(encoding="utf-8-sig", newline="") as file:
        for row in csv.DictReader(file, delimiter="\t"):
            patient = row["patient_id"]
            time = parse_time(row["time"])
            values = tuple(float(row[field]) if row[field].strip() else math.nan for field in columns)
            if time in result[patient]:
                raise ValueError(f"Duplicate patient/time row in {path.name}.")
            if all(map(math.isfinite, values)):
                result[patient][time] = values
    return result


def load_examples(directory):
    respiration = read_table(
        directory / "ramic_respiratorydata.tab",
        lambda value: datetime.fromisoformat(value).astimezone(timezone.utc).replace(tzinfo=None),
        SIGNALS,
    )
    asynchrony = read_table(
        directory / "ramic_asynchronydata.tab",
        lambda value: datetime.strptime(value, "%d/%m/%Y %H:%M"),
        ("DT", "breaths"),
    )
    examples = {}
    for patient in sorted(respiration.keys() & asynchrony.keys()):
        measurements, events = respiration[patient], asynchrony[patient]
        patient_rows = []
        for time in sorted(measurements.keys() & events.keys()):
            history = [time - i * BIN for i in reversed(range(HISTORY_BINS))]
            future = [time + i * BIN for i in range(1, FORECAST_BINS + 1)]
            if any(previous not in measurements or previous not in events for previous in history):
                continue
            if any(next_bin not in events for next_bin in future):
                continue
            observed = [events[point] for point in [*history, *future]]
            if any(count < 0 or breaths <= 0 or count > breaths for count, breaths in observed):
                continue
            current = measurements[time]
            changes = [value - past for value, past in zip(current, measurements[history[0]])]
            recent_rate = sum(events[point][0] for point in history) / sum(events[point][1] for point in history)
            # Each row is timestamped at bin start. A decision is made after that bin ends.
            patient_rows.append({
                "time": time + BIN,
                "features": [*current, *changes, recent_rate],
                "event": int(any(events[point][0] > 0 for point in future)),
                "observed": int(events[time][0]),
            })
        if patient_rows:
            examples[patient] = patient_rows
    return examples


def split_patients(examples):
    patients = sorted(examples)
    random.Random(731).shuffle(patients)
    train_end, validation_end = round(len(patients) * 0.67), round(len(patients) * 0.83)
    return patients[:train_end], patients[train_end:validation_end], patients[validation_end:]


def ranking(scores, labels):
    ranked = sorted(zip(scores, labels), key=lambda pair: pair[0], reverse=True)
    positives = sum(labels)
    negatives = len(labels) - positives
    if not positives or not negatives:
        raise ValueError("Each evaluation split requires positive and negative windows.")
    tp = fp = area_roc = area_pr = 0
    for threshold, group in groupby(ranked, key=lambda pair: pair[0]):
        previous_tp, previous_fp = tp, fp
        for _, label in group:
            tp += label
            fp += 1 - label
        area_roc += (fp - previous_fp) * (tp + previous_tp) / (2 * positives * negatives)
        area_pr += (tp - previous_tp) / positives * tp / (tp + fp)
        yield threshold, tp, fp, area_roc, area_pr


def validation_threshold(scores, labels):
    positives = sum(labels)
    return max(ranking(scores, labels), key=lambda row: 2 * row[1] / (positives + row[1] + row[2]))[0]


def evaluate(scores, labels, threshold):
    positives, total = sum(labels), len(labels)
    tp = fp = 0
    for score, label in zip(scores, labels):
        if score >= threshold:
            tp += label
            fp += 1 - label
    *_, roc_auc, average_precision = list(ranking(scores, labels))[-1]
    return {
        "rocAuc": roc_auc,
        "averagePrecision": average_precision,
        "sensitivity": tp / positives,
        "specificity": 1 - fp / (total - positives),
        "falseAlertWindows": fp,
        "threshold": threshold,
    }


def replay_from_holdout(examples, patients):
    # Fixed selection rule independent of model scores and outcome labels.
    rows = next((
        section
        for patient in patients
        for start in range(min(48, len(examples[patient]) - 17))
        if (section := examples[patient][start:start + 18])[-1]["time"] - section[0]["time"] == 17 * BIN
    ), examples[patients[0]][:18])
    origin = rows[0]["time"]
    return [{
        "minute": int((row["time"] - origin).total_seconds() // 60),
        "features": row["features"],
        "observed": row["observed"],
    } for row in rows]


def progress(message):
    # Progress goes to stderr so stdout stays clean JSON.
    print(f"[train_ramic] {message}", file=sys.stderr, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=ROOT / "data" / "ramic-i")
    parser.add_argument("--output", type=Path, default=ROOT / "client" / "src" / "generated" / "ramic-study.json")
    args = parser.parse_args()

    progress(f"Loading tables from {args.data}")
    examples = load_examples(args.data)
    progress(f"Built windows for {len(examples)} patients")
    train_ids, val_ids, test_ids = split_patients(examples)
    train, validation, test = (
        [row for patient in ids for row in examples[patient]] for ids in (train_ids, val_ids, test_ids)
    )
    progress(f"Training on {len(train)} windows ({len(train_ids)} patients)")
    model = train_gradient_boosting([row["features"] for row in train], [row["event"] for row in train])
    progress(f"Trained {len(model['trees'])} trees; evaluating on held-out patients")
    metrics = {}
    for name, score in (
        ("model", lambda features: model_score(model, features)),
        ("baseline", lambda features: 100 * features[-1]),
    ):
        threshold = validation_threshold([score(row["features"]) for row in validation], [row["event"] for row in validation])
        metrics[name] = evaluate([score(row["features"]) for row in test], [row["event"] for row in test], threshold)
    result = {
        "source": "RAMIC-I v3.0, Santos Pulpón et al. (2025), CC BY 4.0",
        "doi": "https://doi.org/10.34810/DATA2509",
        "featureNames": FEATURE_NAMES,
        "historyMinutes": HISTORY_BINS * 10,
        "horizonMinutes": FORECAST_BINS * 10,
        "training": {"patients": len(train_ids), "windows": len(train)},
        "validation": {"patients": len(val_ids), "windows": len(validation)},
        "test": {"patients": len(test_ids), "windows": len(test), "positiveWindows": sum(row["event"] for row in test)},
        "metrics": metrics,
        "model": model,
        "replay": replay_from_holdout(examples, test_ids),
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    progress(f"Saved {args.output}")
    print(json.dumps({key: result[key] for key in ("training", "validation", "test", "metrics")}, indent=2))


if __name__ == "__main__":
    main()
