"""Turn downloaded VitalDB numeric tracks into per-minute feature/label tables."""

from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor
import os
from pathlib import Path
import sys

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from features import FEATURE_NAMES, SIGNALS, compute_features, label_windows  # noqa: E402

DEFAULT_ROOT = Path(os.environ.get("SYMB_DATA_DIR", Path.home() / "SymbHackss-data"))

# signal -> track names in priority order (ventilator first, then monitor)
TRACKS = {
    "rr": ["Primus/RR_CO2", "Solar8000/VENT_RR", "Solar8000/RR_CO2"],
    "vt": ["Primus/TV", "Solar8000/VENT_TV"],
    "mv": ["Primus/MV", "Solar8000/VENT_MV"],
    "etco2": ["Primus/ETCO2", "Solar8000/ETCO2"],
    "pip": ["Primus/PIP_MBAR", "Solar8000/VENT_PIP"],
    "pplat": ["Primus/PPLAT_MBAR", "Solar8000/VENT_PPLAT"],
    "peep": ["Primus/PEEP_MBAR", "Solar8000/VENT_MEAS_PEEP"],
    "spo2": ["Solar8000/PLETH_SPO2"],
    "hr": ["Solar8000/HR"],
}


def read_track(path: Path) -> pd.Series | None:
    try:
        frame = pd.read_csv(path)
    except (OSError, ValueError, EOFError):
        return None
    if frame.shape[1] < 2 or frame.empty:
        return None
    frame = frame.iloc[:, :2].dropna()
    frame.columns = ["time", "value"]
    frame = frame[(frame["time"] >= 0)]
    if frame.empty:
        return None
    minute = (frame["time"] // 60).astype(int)
    return frame.groupby(minute)["value"].median()


def case_minutes(case_dir: Path) -> pd.DataFrame | None:
    columns = {}
    for signal, names in TRACKS.items():
        merged = None
        for name in names:
            series = read_track(case_dir / f"{name.replace('/', '__')}.csv")
            if series is None:
                continue
            low, high = SIGNALS[signal][1:]
            series = series.where((series >= low) & (series <= high))
            merged = series if merged is None else merged.combine_first(series)
        if merged is not None:
            columns[signal] = merged
    # Must be a ventilated case with breathing and oxygenation data.
    if not {"vt", "rr", "spo2"} <= columns.keys():
        return None
    frame = pd.DataFrame(columns).sort_index()
    ventilated = frame["vt"].notna() & frame["rr"].notna()
    if ventilated.sum() < 60:
        return None
    first, last = ventilated[ventilated].index[[0, -1]]
    frame = frame.loc[first:last]
    return frame.reindex(range(first, last + 1))


def process(case_dir: Path):
    frame = case_minutes(case_dir)
    if frame is None:
        return None
    features = compute_features(frame)
    label, usable, kind = label_windows(frame)
    table = features[usable].astype("float32")
    table["label"] = label[usable].astype("int8")
    table["minute"] = table.index.astype("int32")
    table["case"] = int(case_dir.name)
    events = int(((kind > 0) & (kind.shift(fill_value=0) == 0)).sum())
    return table, {"case": int(case_dir.name), "minutes": len(frame), "events": events,
                   "hypox_minutes": int((kind & 1).astype(bool).sum()),
                   "hyperc_minutes": int((kind & 2).astype(bool).sum())}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT)
    parser.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) - 1))
    parser.add_argument("--limit", type=int, help="Only process the first N cases (testing).")
    args = parser.parse_args()

    track_root = args.root / "vitaldb" / "tracks"
    cases = sorted((path for path in track_root.iterdir() if path.is_dir()), key=lambda p: int(p.name))
    if args.limit:
        cases = cases[:args.limit]
    print(f"[build] {len(cases)} VitalDB cases", flush=True)

    tables, summaries = [], []
    with ProcessPoolExecutor(args.workers) as pool:
        for index, result in enumerate(pool.map(process, cases, chunksize=8), 1):
            if result is not None:
                tables.append(result[0])
                summaries.append(result[1])
            if index % 250 == 0:
                print(f"[build] {index}/{len(cases)} processed, {len(tables)} usable", flush=True)

    output = args.root / "processed"
    output.mkdir(parents=True, exist_ok=True)
    data = pd.concat(tables, ignore_index=True)
    data.to_parquet(output / "vitaldb_minutes.parquet", index=False)
    summary = pd.DataFrame(summaries)
    summary.to_csv(output / "vitaldb_cases.csv", index=False)
    print(f"[build] usable cases {len(summary)}; rows {len(data):,}; "
          f"positive rows {int(data['label'].sum()):,} ({data['label'].mean():.2%}); "
          f"cases with an event {(summary['events'] > 0).sum()}", flush=True)
    coverage = data[[f"{signal}_now" for signal in SIGNALS]].notna().mean().round(3)
    print("[build] signal coverage:\n" + coverage.to_string(), flush=True)


if __name__ == "__main__":
    main()
