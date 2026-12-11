"""Export held-out VitalDB cases for the dashboard replay and check JS/Python parity.

Picks test cases by a fixed rule (not by how the model scored them):
  1. the first test cases (by case id) that contain a ventilatory event, and
  2. the first test case without any event, as a steady comparison.
Writes per-minute raw signals; the browser recomputes features and scores.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys

import lightgbm as lgb
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_vitaldb import case_minutes  # noqa: E402
from features import SIGNALS, compute_features, event_mask, FEATURE_NAMES  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
DATA = Path(os.environ.get("SYMB_DATA_DIR", Path.home() / "SymbHackss-data"))
GENERATED = ROOT / "client" / "src" / "generated"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--events", type=int, default=3)
    parser.add_argument("--max-minutes", type=int, default=240)
    args = parser.parse_args()

    model = json.loads((GENERATED / "risk-model.json").read_text(encoding="utf-8"))
    booster = lgb.Booster(model_file=str(DATA / "processed" / "risk-model.lgb.txt"))
    chosen, steady = [], None
    for case in model["testCases"]:
        frame = case_minutes(DATA / "vitaldb" / "tracks" / str(case))
        if frame is None or frame["etco2"].notna().mean() < 0.8:
            continue
        event = event_mask(frame)[0].to_numpy()
        onsets = np.flatnonzero(event & ~np.r_[False, event[:-1]])
        onsets = onsets[onsets >= 45]  # need history before the event
        if len(onsets) and len(chosen) < args.events:
            onset = int(onsets[0])
            start = max(0, onset - 120)
            chosen.append((case, frame.iloc[start:onset + 30], onset - start))
        elif not event.any() and steady is None:
            steady = (case, frame.iloc[:args.max_minutes], None)
        if len(chosen) >= args.events and steady is not None:
            break

    cases = []
    parity_error = 0.0
    for case, frame, onset in [*chosen, *([steady] if steady else [])]:
        frame = frame.reset_index(drop=True)
        rows = []
        for minute, values in frame.iterrows():
            row = {"minute": int(minute)}
            for signal in SIGNALS:
                value = values[signal]
                if np.isfinite(value):
                    row[signal] = round(float(value), 2)
            rows.append(row)
        # Python reference scores (rounded values, as the browser will see them)
        rounded = frame.round(2)
        features = compute_features(rounded)
        python_scores = 100 * booster.predict(features[FEATURE_NAMES])
        kind = "Event" if onset is not None else "No event"
        cases.append({
            "id": f"vitaldb-{case}",
            "title": f"VitalDB case {case} · {kind.lower()}" + (f" at minute {onset}" if onset is not None else ""),
            "eventMinute": onset,
            "rows": rows,
            "pythonScores": [round(float(s), 3) for s in python_scores],
        })
    output = GENERATED / "risk-replay.json"
    output.write_text(json.dumps({
        "source": "VitalDB open dataset (CC BY 4.0), held-out test cases",
        "selection": "First test cases by case ID with a ventilatory event after 45 min of monitoring, plus the first without an event.",
        "cases": cases,
    }, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"[replay] wrote {len(cases)} cases to {output}")


if __name__ == "__main__":
    main()
