"""Create Model A source, quality, event, feature and label tables in resumable batches."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import json
import platform

import numpy as np
import pandas as pd
import pyarrow

from .pipeline_config import POLICIES, configuration
from .pipeline_io import sha256_file, write_json, write_table
from .vitaldb_events import event_rows, intervals, quality_intervals
from .vitaldb_features import audit_feature_columns, feature_dictionary
from .vitaldb_features import feature_rows
from .vitaldb_labels import decision_times, prediction_rows
from .vitaldb_scan import load_cases, read_case


TABLES = ("track_manifest", "event_ledger", "event_constituents", "quality_intervals",
          "observation_intervals", "decisions", "features")
BATCH_SIZE = 128


def prepare_case(root, case):
    tracks, inventory = read_case(root, case)
    spo2 = tracks["spo2"]
    supports = {policy.name: intervals(spo2, policy.gap) for policy in POLICIES}
    source = inventory[0]["source_file"]
    events, constituents, unresolved = event_rows(case, spo2, tracks["hr"], source, supports)
    times = decision_times(case, tracks)
    observed = [{"caseid": case["caseid"], "subjectid": case["subjectid"],
                 "policy": name, "start_s": float(a), "end_s": float(b), "source_file": source}
                for name, periods in supports.items() for a, b in periods if b > a]
    return (
        inventory, events, constituents, quality_intervals(case, spo2, source, supports["lenient"], unresolved),
        observed, prediction_rows(case, times, events, unresolved, supports), feature_rows(case, tracks, times),
    )


def input_manifest(root):
    here = Path(__file__).parent
    modules = ("pipeline_config.py", "vitaldb_scan.py", "vitaldb_events.py", "vitaldb_labels.py",
               "vitaldb_features.py", "run_vitaldb.py")
    return {
        "source_root": str(root.resolve()),
        "inputs": {name: sha256_file(root / name) for name in ("cases.csv", "trks.csv")},
        "implementation": {name: sha256_file(here / name) for name in modules},
        "python": platform.python_version(),
        "packages": {"numpy": np.__version__, "pandas": pd.__version__, "pyarrow": pyarrow.__version__},
        "batch_size": BATCH_SIZE,
        "configuration": configuration(),
        "feature_dictionary": feature_dictionary(),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True, help="Directory containing cases.csv, trks.csv and tracks/.")
    parser.add_argument("--output", type=Path, required=True, help="Model A output directory.")
    parser.add_argument("--workers", type=int, default=12)
    parser.add_argument("--limit", type=int, help="Limit case count for a separate smoke-test output directory.")
    args = parser.parse_args()
    cases = load_cases(args.root)
    if args.limit is not None:
        cases = cases.head(args.limit)
    if cases.empty or not (args.root / "tracks").is_dir():
        parser.error("VitalDB input is empty or its tracks directory is missing")
    numbers = cases.caseid.tolist()
    jobs = cases.to_dict("records")
    directory = args.output / "_checkpoints"
    manifest = input_manifest(args.root)
    manifest["case_ids"] = numbers
    manifest_path = args.output / "source_manifest.json"
    if manifest_path.exists():
        # Compare through JSON to normalise tuples and dictionary order.
        if json.loads(manifest_path.read_text(encoding="utf-8")) != json.loads(json.dumps(manifest)):
            raise SystemExit("Checkpoint inputs or code changed. Use a fresh output directory.")
    else:
        write_json(manifest_path, manifest)

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for start in range(0, len(jobs), BATCH_SIZE):
            batch_dir = directory / f"{start:05}"
            marker = batch_dir / "complete.json"
            cases_in_batch = jobs[start:start + BATCH_SIZE]
            if marker.exists() and all((batch_dir / f"{table}.parquet").exists() for table in TABLES):
                continue
            results = list(pool.map(lambda case: prepare_case(args.root, case), cases_in_batch))
            sizes = {}
            for table, column in zip(TABLES, zip(*results)):
                frame = pd.DataFrame([row for case_rows in column for row in case_rows])
                if table == "decisions" and not frame.empty:
                    frame["target"] = frame["target"].astype("Int8")
                write_table(batch_dir / f"{table}.parquet", frame)
                sizes[table] = len(frame)
            write_json(marker, {"last_case": cases_in_batch[-1]["caseid"], "rows": sizes})
            print(f"VitalDB {min(start + BATCH_SIZE, len(jobs))}/{len(jobs)} cases checkpointed", flush=True)

    totals = {}
    for table in TABLES:
        blocks = [pd.read_parquet(directory / f"{start:05}" / f"{table}.parquet")
                  for start in range(0, len(jobs), BATCH_SIZE)]
        blocks = [block for block in blocks if len(block)]
        frame = pd.concat(blocks, ignore_index=True) if blocks else pd.DataFrame()
        if table == "features" and not frame.empty:
            audit_feature_columns(frame.columns)
        if table == "decisions" and not frame.empty:
            frame["target"] = frame["target"].astype("Int8")
        write_table(args.output / f"{table}.parquet", frame)
        totals[table] = len(frame)
    write_json(args.output / "prepared.json", totals)
    print(totals)


if __name__ == "__main__":
    main()
