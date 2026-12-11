"""Train the Ventilatory Failure Risk Score and export it for the browser + API.

Gradient-boosted trees (LightGBM). "Epochs" for boosting = boosting rounds: we
allow up to --rounds trees and stop when the validation patients stop improving
(early stopping), which is what prevents a large round count from overfitting.

Patients (cases) are split before training: 70 % train / 15 % validation / 15 % test.
Thresholds are chosen on validation only; all reported metrics are on test.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys
import time

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, roc_auc_score

sys.path.insert(0, str(Path(__file__).resolve().parent))
from features import (  # noqa: E402
    ALL_SIGNALS, BASELINE_MINUTES, CURRENT_MINUTES, FEATURE_NAMES, HORIZON_MINUTES,
    HYPERCAPNIA_ETCO2, HYPERCAPNIA_MINUTES, HYPOXAEMIA_MINUTES, HYPOXAEMIA_SPO2,
    SIGNALS, SLOPE_MINUTES,
)

ROOT = Path(__file__).resolve().parents[3]
DEFAULT_DATA = Path(os.environ.get("SYMB_DATA_DIR", Path.home() / "SymbHackss-data"))
DEFAULT_OUTPUT = ROOT / "client" / "src" / "generated" / "risk-model.json"


def rule_score(frame: pd.DataFrame) -> np.ndarray:
    """Transparent ventilation early-warning score (0-100), mirrored in riskFeatures.js."""
    points = np.zeros(len(frame))
    f = frame.fillna(np.nan)
    points += 2 * (f["rsbi_now"] > 105) + 1 * (f["rsbi_now"].between(80, 105))
    points += 2 * (f["rr_now"] > 30) + 1 * (f["rr_now"].between(24, 30))
    points += 2 * (f["etco2_now"] >= 45) + 1 * (f["etco2_delta"] >= 5)
    points += 1 * (f["etco2_slope"] > 0.3)
    points += 2 * (f["spo2_slope"] < -0.3) + 1 * (f["spo2_now"] < 94)
    points += 1 * (f["cdyn_delta"] < -8) + 1 * (f["pip_delta"] > 5)
    points += 1 * (f["vt_delta"] < -80) + 1 * (f["mv_delta"] < -1.5)
    return np.minimum(100, np.asarray(points, dtype=float) / 12 * 100)


def split_cases(cases, seed):
    rng = np.random.default_rng(seed)
    cases = np.array(sorted(set(cases)))
    rng.shuffle(cases)
    a, b = int(len(cases) * 0.70), int(len(cases) * 0.85)
    return set(cases[:a]), set(cases[a:b]), set(cases[b:])


def best_threshold(scores, labels, max_alarm_rate=None):
    """Threshold maximizing F1 on validation (optionally capped false-alarm rate)."""
    order = np.argsort(-scores)
    s, y = scores[order], labels[order]
    tp = np.cumsum(y)
    fp = np.cumsum(1 - y)
    f1 = 2 * tp / (y.sum() + tp + fp)
    distinct = np.r_[s[1:] != s[:-1], True]
    f1 = np.where(distinct, f1, -1)
    return float(s[int(np.argmax(f1))])


def alert_metrics(frame, scores, threshold, consecutive=2):
    """Event-level metrics on test cases: lead time and false alerts per patient-day.

    An alert fires after `consecutive` minutes at/above threshold, then re-arms after 30 min.
    """
    frame = frame.assign(score=scores)
    lead_times, false_alerts, caught, events = [], 0, 0, 0
    minutes_observed = 0
    for _, case in frame.groupby("case", sort=False):
        case = case.sort_values("minute")
        minutes_observed += len(case)
        minute = case["minute"].to_numpy()
        high = case["score"].to_numpy() >= threshold
        label = case["label"].to_numpy().astype(bool)
        run = 0
        alerts = []
        last_alert = -10_000
        for i in range(len(case)):
            run = run + 1 if high[i] and (i == 0 or minute[i] - minute[i - 1] == 1) else (1 if high[i] else 0)
            if run >= consecutive and minute[i] - last_alert >= 30:
                alerts.append(i)
                last_alert = minute[i]
        # event onsets are where a positive window run ends (label stops just before onset)
        ends = [i for i in range(len(case)) if label[i] and (i + 1 == len(case) or not label[i + 1]
                                                         or minute[i + 1] - minute[i] > 1)]
        for end in ends:
            onset = minute[end] + 1
            events += 1
            window = [a for a in alerts if onset - HORIZON_MINUTES <= minute[a] < onset]
            if window:
                caught += 1
                lead_times.append(int(onset - minute[window[0]]))
        false_alerts += sum(1 for a in alerts if not label[a])
    days = minutes_observed / 1440
    return {
        "events": events,
        "eventsWarned": caught,
        "eventSensitivity": caught / events if events else None,
        "medianLeadMinutes": float(np.median(lead_times)) if lead_times else None,
        "falseAlertsPerPatientDay": false_alerts / days if days else None,
        "monitoredPatientDays": round(days, 1),
    }


def window_metrics(labels, scores, threshold):
    predicted = scores >= threshold
    tp = int((predicted & (labels == 1)).sum())
    fp = int((predicted & (labels == 0)).sum())
    positives = int(labels.sum())
    negatives = len(labels) - positives
    return {
        "rocAuc": float(roc_auc_score(labels, scores)),
        "averagePrecision": float(average_precision_score(labels, scores)),
        "sensitivity": tp / positives,
        "specificity": 1 - fp / negatives,
        "threshold": float(threshold),
        "windows": len(labels),
        "positiveWindows": positives,
    }


def export_trees(booster: lgb.Booster):
    """Flatten LightGBM trees to compact arrays the JS evaluator walks.

    Per tree arrays: f (feature, -1 leaf), t (threshold), l/r (child index),
    d (1 = missing goes left), v (node value: leaf value or internal value).
    """
    dump = booster.dump_model()
    trees = []
    for info in dump["tree_info"]:
        nodes = {"f": [], "t": [], "l": [], "r": [], "d": [], "v": []}

        def walk(node):
            index = len(nodes["f"])
            for key in nodes:
                nodes[key].append(0)
            if "leaf_value" in node:
                nodes["f"][index] = -1
                nodes["v"][index] = round(node["leaf_value"], 6)
                return index
            if node.get("decision_type", "<=") != "<=":
                raise ValueError("Only numerical <= splits are supported.")
            nodes["f"][index] = node["split_feature"]
            nodes["t"][index] = float(node["threshold"])
            # missing_type None/Zero: LightGBM treats NaN as 0 for the comparison
            missing = node.get("missing_type", "None")
            nodes["d"][index] = 1 if node.get("default_left", True) else 0
            if missing != "NaN":
                nodes["d"][index] = 2  # compare 0 instead of NaN
            nodes["v"][index] = round(node.get("internal_value", 0.0), 6)
            nodes["l"][index] = walk(node["left_child"])
            nodes["r"][index] = walk(node["right_child"])
            return index

        walk(info["tree_structure"])
        trees.append(nodes)
    return trees


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", type=Path, default=DEFAULT_DATA / "processed" / "vitaldb_minutes.parquet")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--rounds", type=int, default=20000, help="Maximum boosting rounds ('epochs').")
    parser.add_argument("--learning-rate", type=float, default=0.02)
    parser.add_argument("--leaves", type=int, default=15)
    parser.add_argument("--early-stopping", type=int, default=400)
    parser.add_argument("--seed", type=int, default=731)
    args = parser.parse_args()

    started = time.time()
    data = pd.read_parquet(args.data)
    print(f"[train] {len(data):,} rows from {data['case'].nunique():,} cases; "
          f"positives {data['label'].mean():.2%}", flush=True)
    train_ids, val_ids, test_ids = split_cases(data["case"].unique(), args.seed)
    parts = {name: data[data["case"].isin(ids)] for name, ids in
             (("train", train_ids), ("validation", val_ids), ("test", test_ids))}

    params = {
        "objective": "binary",
        "learning_rate": args.learning_rate,
        "num_leaves": args.leaves,
        "min_data_in_leaf": 200,
        "feature_fraction": 0.8,
        "bagging_fraction": 0.8,
        "bagging_freq": 1,
        "lambda_l2": 5.0,
        "metric": ["auc", "average_precision", "binary_logloss"],
        "first_metric_only": True,
        "verbose": -1,
        "seed": args.seed,
        "num_threads": os.cpu_count() or 4,
    }
    train_set = lgb.Dataset(parts["train"][FEATURE_NAMES], parts["train"]["label"], free_raw_data=False)
    val_set = lgb.Dataset(parts["validation"][FEATURE_NAMES], parts["validation"]["label"], reference=train_set)
    history = {}
    booster = lgb.train(
        params, train_set, num_boost_round=args.rounds, valid_sets=[train_set, val_set],
        valid_names=["train", "validation"],
        callbacks=[lgb.early_stopping(args.early_stopping, first_metric_only=True),
                   lgb.log_evaluation(100), lgb.record_evaluation(history)],
    )
    print(f"[train] best round {booster.best_iteration} of max {args.rounds}", flush=True)

    def predict(frame):
        return 100 * booster.predict(frame[FEATURE_NAMES], num_iteration=booster.best_iteration)

    val_scores, test_scores = predict(parts["validation"]), predict(parts["test"])
    rule_val, rule_test = rule_score(parts["validation"]), rule_score(parts["test"])
    model_threshold = best_threshold(val_scores, parts["validation"]["label"].to_numpy())
    rule_threshold = best_threshold(rule_val, parts["validation"]["label"].to_numpy())
    y_test = parts["test"]["label"].to_numpy()
    metrics = {
        "model": {**window_metrics(y_test, test_scores, model_threshold),
                  **alert_metrics(parts["test"], test_scores, model_threshold)},
        "rule": {**window_metrics(y_test, rule_test, rule_threshold),
                 **alert_metrics(parts["test"], rule_test, rule_threshold)},
    }

    gain = booster.feature_importance("gain", iteration=booster.best_iteration)
    importance = sorted(zip(FEATURE_NAMES, gain.tolist()), key=lambda p: -p[1])
    trees = export_trees(booster)[: booster.best_iteration]
    result = {
        "name": "Ventilatory Failure Risk Score",
        "trainedAt": time.strftime("%Y-%m-%d %H:%M"),
        "source": "VitalDB open dataset (Lee et al., Sci Data 2022), CC BY 4.0",
        "outcome": (f"Onset within {HORIZON_MINUTES} min of SpO2 < {HYPOXAEMIA_SPO2}% for >= {HYPOXAEMIA_MINUTES} min "
                    f"or EtCO2 >= {HYPERCAPNIA_ETCO2} mmHg for >= {HYPERCAPNIA_MINUTES} min"),
        "windows": {"currentMinutes": CURRENT_MINUTES, "baselineMinutes": BASELINE_MINUTES,
                    "slopeMinutes": SLOPE_MINUTES, "horizonMinutes": HORIZON_MINUTES},
        "signals": {name: {"unit": unit, "low": low, "high": high} for name, (unit, low, high) in SIGNALS.items()},
        "derivedSignals": [s for s in ALL_SIGNALS if s not in SIGNALS],
        "featureNames": FEATURE_NAMES,
        "split": {name: {"cases": int(frame["case"].nunique()), "windows": len(frame),
                         "positiveWindows": int(frame["label"].sum())} for name, frame in parts.items()},
        "training": {"maxRounds": args.rounds, "bestRound": booster.best_iteration,
                     "learningRate": args.learning_rate, "leaves": args.leaves,
                     "seconds": round(time.time() - started)},
        "thresholds": {"amber": round(model_threshold * 0.6, 3), "red": round(model_threshold, 3)},
        "metrics": metrics,
        "importance": [{"feature": f, "gain": round(g, 1)} for f, g in importance[:20]],
        "learningCurve": {k: [round(v, 5) for v in history["validation"][k][::25]] for k in ("auc",)},
        "testCases": sorted(int(case) for case in test_ids),
        "bias": 0.0,
        "trees": trees,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, separators=(",", ":")) + "\n", encoding="utf-8")
    booster_path = args.data.parent / "risk-model.lgb.txt"
    booster.save_model(str(booster_path), num_iteration=booster.best_iteration)
    print(f"[train] LightGBM model saved to {booster_path}")
    print(json.dumps({k: result[k] for k in ("split", "training", "thresholds", "metrics")}, indent=2))
    print(f"[train] top features: {[f for f, _ in importance[:8]]}")
    print(f"[train] wrote {args.output} ({args.output.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
