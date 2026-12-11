"""External check of the risk model on ICU patients (RAMIC-I v3, CC BY 4.0).

RAMIC-I gives 10-minute ventilator summaries for ventilated ICU patients but no
EtCO2, so only the hypoxaemia part of the outcome can be tested here:
SpO2 < 90 % in a 10-minute summary, onset within the next 60 minutes.
Each 10-minute summary is spread over its 10 minutes so the live feature code runs unchanged.
This tests transfer from surgical (training) to ICU patients; expect lower performance.
"""

from __future__ import annotations

import argparse
from datetime import timezone
import json
import os
from pathlib import Path
import sys

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, roc_auc_score

sys.path.insert(0, str(Path(__file__).resolve().parent))
from features import FEATURE_NAMES, compute_features, label_windows  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
DATA = Path(os.environ.get("SYMB_DATA_DIR", Path.home() / "SymbHackss-data"))
COLUMNS = {"resp_rate": "rr", "tidal_volume": "vt", "peak_press": "pip", "plat_press": "pplat",
           "peep": "peep", "sp02": "spo2", "heart_rate": "hr"}


def number(series):
    return pd.to_numeric(series.astype(str).str.replace(",", ".", regex=False).replace({"NaN": None, "nan": None}),
                         errors="coerce")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    default = ROOT / "data" / "ramic-i" / "ramic_respiratorydata.tab"
    parser.add_argument("--table", type=Path, default=default if default.exists() else DATA / "ramic-i" / "ramic_respiratorydata.tab")
    args = parser.parse_args()

    raw = pd.read_csv(args.table, sep="\t", dtype=str)
    raw["time"] = pd.to_datetime(raw["time"], utc=True)
    booster = lgb.Booster(model_file=str(DATA / "processed" / "risk-model.lgb.txt"))
    model = json.loads((ROOT / "client" / "src" / "generated" / "risk-model.json").read_text(encoding="utf-8"))

    rows = []
    for patient, group in raw.groupby("patient_id"):
        group = group.sort_values("time")
        start = group["time"].iloc[0]
        minute = ((group["time"] - start).dt.total_seconds() // 60).astype(int)
        frame = pd.DataFrame({new: number(group[old]).to_numpy() for old, new in COLUMNS.items()}, index=minute)
        frame = frame[~frame.index.duplicated()]
        frame["mv"] = frame["rr"] * frame["vt"] / 1000
        grid = frame.reindex(range(0, frame.index.max() + 10)).ffill(limit=9)
        features = compute_features(grid)
        label, usable, _ = label_windows(grid)
        keep = usable & grid["spo2"].notna()
        # score once per 10-minute summary (the decision points actually observed)
        keep &= pd.Series(grid.index.isin(frame.index + 9), index=grid.index)
        part = features[keep].copy()
        part["label"] = label[keep].astype(int)
        part["patient"] = patient
        rows.append(part)

    data = pd.concat(rows)
    scores = 100 * booster.predict(data[FEATURE_NAMES])
    y = data["label"].to_numpy()
    threshold = model["thresholds"]["red"]
    alert = scores >= threshold
    result = {
        "patients": int(data["patient"].nunique()),
        "decisionPoints": len(data),
        "positive": int(y.sum()),
        "rocAuc": float(roc_auc_score(y, scores)) if 0 < y.sum() < len(y) else None,
        "averagePrecision": float(average_precision_score(y, scores)) if y.sum() else None,
        "prevalence": float(y.mean()),
        "sensitivityAtRed": float(alert[y == 1].mean()) if y.sum() else None,
        "specificityAtRed": float(1 - alert[y == 0].mean()),
    }
    print(json.dumps(result, indent=2))
    path = ROOT / "client" / "src" / "generated" / "risk-external.json"
    path.write_text(json.dumps({"dataset": "RAMIC-I v3 (ICU, CC BY 4.0)",
                                "outcome": "SpO2 < 90% onset within 60 min (no EtCO2 in this dataset)",
                                **result}, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
