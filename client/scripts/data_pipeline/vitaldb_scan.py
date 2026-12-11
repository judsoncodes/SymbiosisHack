"""Read native VitalDB observations while retaining source and quality provenance."""

from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import gzip

import numpy as np
import pandas as pd

from .pipeline_config import VITAL_TRACKS


CASE_COLUMNS = ("caseid", "subjectid", "casestart", "caseend", "anestart", "aneend", "opstart", "opend")


@dataclass
class Track:
    time: np.ndarray
    values: np.ndarray
    valid: np.ndarray


def load_cases(root):
    table = pd.read_csv(root / "cases.csv", usecols=CASE_COLUMNS)
    if table.caseid.duplicated().any() or table[["caseid", "subjectid"]].isna().any().any():
        raise ValueError("Invalid VitalDB case or subject IDs")
    return table.sort_values("caseid")


def native_csv(payload, source):
    header, _, body = payload.partition(b"\n")
    if header.decode("utf-8-sig").strip().split(",") != ["Time", source]:
        raise ValueError(f"Unexpected track columns for {source}")
    if not body.strip():
        return np.empty((0, 2))
    return pd.read_csv(BytesIO(body), names=["time", "value"], dtype=float).to_numpy()


def read_track(root, directory, filenames, case, logical):
    source, original_unit, unit, bounds, factor = VITAL_TRACKS[logical]
    basename = source.replace("/", "__") + ".csv"
    path = filenames.get(basename, filenames.get(basename + ".gz", directory / basename))
    record = {
        "signal": logical, "track": source, "source_unit": original_unit, "unit": unit,
        "source_file": path.relative_to(root).as_posix(), "status": "ok", "sha256": None,
        "rows": None, "duplicate_rows": None, "conflicting_timestamps": None, "nonfinite_values": None,
        "invalid_timestamps": None, "out_of_case_rows": None, "implausible_values": None,
        "first_s": None, "last_s": None, "median_interval_s": None, "observed_hz": None,
    }
    empty = np.array([], dtype=float)
    try:
        payload = path.read_bytes()
        record["sha256"] = sha256(payload).hexdigest()
        if payload.startswith(b"\x1f\x8b"):
            payload = gzip.decompress(payload)
        rows = native_csv(payload, source)
    except FileNotFoundError:
        record["status"] = "source_file_missing"
        return Track(empty, empty, empty.astype(bool)), record
    except (OSError, ValueError, EOFError) as error:
        record["status"] = f"{type(error).__name__}: {error}"
        return Track(empty, empty, empty.astype(bool)), record

    time, values = rows.T
    record["rows"] = len(time)
    record["invalid_timestamps"] = int((~np.isfinite(time)).sum())
    in_case = np.isfinite(time) & (time >= case["casestart"]) & (time <= case["caseend"])
    record["out_of_case_rows"] = int((np.isfinite(time) & ~in_case).sum())
    time, values = time[in_case], values[in_case] * factor
    record["nonfinite_values"] = int((~np.isfinite(values)).sum())
    order = np.argsort(time, kind="stable")
    time, values = time[order], values[order]
    unique, first, counts = np.unique(time, return_index=True, return_counts=True)
    record["duplicate_rows"] = len(time) - len(unique)
    collapsed = values[first].copy()
    conflicts = 0
    for i in np.flatnonzero(counts > 1):
        same_time = values[first[i]:first[i] + counts[i]]
        if not np.array_equal(same_time, np.repeat(same_time[0], counts[i]), equal_nan=True):
            collapsed[i] = np.nan
            conflicts += 1
    record["conflicting_timestamps"] = conflicts
    valid = np.isfinite(collapsed) & (collapsed >= bounds[0]) & (collapsed <= bounds[1])
    record["implausible_values"] = int((np.isfinite(collapsed) & ~valid).sum())
    if len(unique):
        record["first_s"], record["last_s"] = float(unique[0]), float(unique[-1])
    if len(unique) > 1:
        record["median_interval_s"] = float(np.median(np.diff(unique)))
        record["observed_hz"] = 1 / record["median_interval_s"]
    return Track(unique, collapsed, valid), record


def read_case(root: Path, case):
    directory = root / "tracks" / str(case["caseid"])
    try:
        filenames = {path.name: path for path in directory.iterdir()}
        state = "ok"
    except OSError as error:
        filenames = {}
        state = type(error).__name__
    tracks, inventory = {}, []
    for logical in VITAL_TRACKS:
        tracks[logical], record = read_track(root, directory, filenames, case, logical)
        inventory.append({**case, "case_track_directory": state, **record})
    return tracks, inventory
