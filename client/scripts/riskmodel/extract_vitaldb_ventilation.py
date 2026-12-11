"""Export a focused per-minute VitalDB table from locally downloaded numeric tracks."""

from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq

from build_vitaldb import DEFAULT_ROOT, TRACKS
from features import SIGNALS, _rolling_slope


# VitalDB's published track dictionary records both pressure sources in mbar
# and both compliance sources in mL/mbar.
CMH2O_PER_MBAR = 100 / 98.0665
SOURCES = {
    "mv": ("Primus/MV", "Solar8000/VENT_MV"),
    "etco2": TRACKS["etco2"],
    "rr": TRACKS["rr"],
    "vt": TRACKS["vt"],
    "compliance": ("Primus/COMPLIANCE", "Solar8000/VENT_COMPL"),
    "pplat": TRACKS["pplat"],
    "pip": TRACKS["pip"],
    "hr": TRACKS["hr"],
    "spo2": TRACKS["spo2"],
}
OUTPUT_NAMES = {
    "mv": "minute_ventilation_l_min",
    "etco2": "etco2_mmhg",
    "rr": "respiratory_rate_breaths_min",
    "vt": "tidal_volume_ml",
    "vt_pbw": "tidal_volume_ml_kg_predicted",
    "rsbi": "rsbi_proxy_breaths_min_l",
    "compliance": "compliance_ml_cmh2o",
    "pplat": "plateau_pressure_cmh2o",
    "pip": "peak_pressure_cmh2o",
    "hr": "heart_rate_bpm",
    "spo2_slope": "spo2_slope_30min_pp_min",
}
METADATA = {
    b"source": b"VitalDB Open Dataset, https://vitaldb.net/dataset/",
    b"license": b"CC BY 4.0, https://creativecommons.org/licenses/by/4.0/",
    b"aggregation": b"Median per case-relative minute. Source tracks are tried in priority order.",
    b"cohort": b"Minutes with measured minute ventilation or tidal volume inside the recorded case.",
    b"minute_ventilation": b"Measured ventilator minute volume in L/min. The Primus measures expiratory volume.",
    b"tidal_volume": b"Total measured tidal volume. Normalized by adult ARDSNet predicted body weight.",
    b"rsbi": b"Proxy from total respiratory rate divided by total tidal volume in liters.",
    b"spo2_slope": b"Least-squares slope over 30 elapsed minutes with at least 15 observed minute bins.",
}


def minute_track(path, track, case_end, factor, bounds):
    data = pd.read_csv(path, usecols=["Time", track], dtype=float, compression="infer")
    time = data["Time"]
    values = data[track] * factor
    valid = time.between(0, case_end, inclusive="left") & values.between(*bounds)
    return values[valid].groupby((time[valid] // 60).astype(int)).median()


def extract_case(job):
    track_root, caseid, case_end, age, sex, height = job
    directory = track_root / str(caseid)
    try:
        files = {path.name: path for path in directory.iterdir()}
    except FileNotFoundError:
        files = {}
    except PermissionError:
        return caseid, None, "access denied"

    readings = {}
    for signal, tracks in SOURCES.items():
        bounds = (3, 200) if signal == "compliance" else SIGNALS[signal][1:]
        factor = 1.0
        if signal in ("pplat", "pip"):
            factor = CMH2O_PER_MBAR
        elif signal == "compliance":
            factor = 1 / CMH2O_PER_MBAR
        reading = pd.Series(dtype=float)
        for track in tracks:
            file = track.replace("/", "__") + ".csv"
            path = files.get(file) or files.get(file + ".gz")
            if path is None:
                continue
            try:
                reading = reading.combine_first(minute_track(path, track, case_end, factor, bounds))
            except PermissionError:
                return caseid, None, f"access denied reading {track}"
        readings[signal] = reading

    frame = pd.DataFrame(readings)
    ventilation_observed = frame[["mv", "vt"]].notna().any(axis=1)
    minutes = frame.index[ventilation_observed]
    if minutes.empty:
        return caseid, None, None

    frame = frame.loc[minutes].reindex(range(minutes.min(), minutes.max() + 1))
    # Use a regular minute grid so the slope accounts for gaps in observations.
    oxygen = frame["spo2"]
    slope = _rolling_slope(oxygen, 31)
    enough_data = (np.arange(len(frame)) >= 30) & oxygen.rolling(31, min_periods=1).count().ge(15) & oxygen.notna()
    frame["spo2_slope"] = slope.where(enough_data)
    frame["rsbi"] = frame["rr"] / (frame["vt"] / 1000)
    base_weight = {"M": 50.0, "F": 45.5}.get(sex, np.nan)
    pbw = base_weight + 0.91 * (height - 152.4) if age >= 18 else np.nan
    frame["vt_pbw"] = frame["vt"] / pbw if pbw > 0 else np.nan

    output = frame.loc[minutes, list(OUTPUT_NAMES)].rename(columns=OUTPUT_NAMES).astype("float32")
    output.insert(0, "minute", output.index.to_numpy(dtype="int32"))
    output.insert(0, "caseid", np.int32(caseid))
    return caseid, output, None


def write_batch(writer, frames):
    batch = pa.Table.from_pandas(pd.concat(frames, ignore_index=True), schema=writer.schema, preserve_index=False)
    writer.write_table(batch)
    frames.clear()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT, help="Parent of the raw vitaldb directory.")
    parser.add_argument("--output", type=Path, required=True, help="Output Parquet path.")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--caseid", type=int, help="Export a single case for inspection.")
    args = parser.parse_args()

    source = args.root / "vitaldb"
    cases = pd.read_csv(source / "cases.csv", usecols=["caseid", "caseend", "age", "sex", "height"])
    if args.caseid is not None:
        cases = cases.loc[cases["caseid"].eq(args.caseid)]
    cases = cases[["caseid", "caseend", "age", "sex", "height"]].sort_values("caseid")
    jobs = [(source / "tracks", *row) for row in cases.itertuples(index=False, name=None)]
    if not source.joinpath("tracks").is_dir():
        parser.error("the local VitalDB tracks directory is missing")

    args.output.parent.mkdir(parents=True, exist_ok=True)
    partial = args.output.with_suffix(".parquet.part")
    schema = pa.schema([("caseid", pa.int32()), ("minute", pa.int32())]
                       + [(name, pa.float32()) for name in OUTPUT_NAMES.values()], metadata=METADATA)
    counts = pd.Series(0, index=list(OUTPUT_NAMES.values()), dtype="int64")
    frames, skipped = [], {}
    rows = kept = 0
    try:
        with pq.ParquetWriter(partial, schema, compression="zstd") as writer, ProcessPoolExecutor(args.workers) as pool:
            for index, (caseid, frame, problem) in enumerate(pool.map(extract_case, jobs, chunksize=8), 1):
                if problem:
                    skipped[caseid] = problem
                if frame is not None:
                    kept += 1
                    rows += len(frame)
                    counts += frame[counts.index].count()
                    frames.append(frame)
                    if len(frames) == 64:
                        write_batch(writer, frames)
                if index % 500 == 0:
                    print(f"Scanned {index:,}/{len(jobs):,} cases, retained {rows:,} minutes", flush=True)
            if frames:
                write_batch(writer, frames)
        if not rows:
            raise SystemExit("No usable ventilation data found.")
        partial.replace(args.output)
    finally:
        partial.unlink(missing_ok=True)

    print(f"{rows:,} minutes from {kept:,} cases written to {args.output}")
    print("Nonmissing values by column")
    print(counts.to_string())
    for caseid, problem in skipped.items():
        print(f"Skipped case {caseid}: {problem}")


if __name__ == "__main__":
    main()
