"""Extract a focused sample of Barcelona SICU recordings with measured inspired volume."""

from __future__ import annotations

import argparse
import gzip
import re
import shutil
import struct
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd
import requests
import vitaldb

from features import SIGNALS, _rolling_slope


BASE_URL = "https://physionet.org/files/barcelona-sicu-signals/1.0.0/vitals/"
INSPIRED = "MV_INSP"
TRACKS = {
    INSPIRED: ("inspired_minute_ventilation_l_min", "l/min"),
    "MV_EXP": ("expired_minute_ventilation_l_min", "l/min"),
    "AWAY_CO2_ET": ("etco2_mmhg", "mmhg"),
    "VENT_RR": ("ventilator_respiratory_rate_breaths_min", "breaths/min"),
    "VENT_RR_SPONT": ("spontaneous_respiratory_rate_breaths_min", "breaths/min"),
    "TV_INSP": ("inspired_tidal_volume_ml", "ml"),
    "TV_EXP": ("expired_tidal_volume_ml", "ml"),
    "PPLAT_CMH2O": ("plateau_pressure_cmh2o", "cmh2o"),
    "PIP_CMH2O": ("peak_pressure_cmh2o", "cmh2o"),
    "HR": ("heart_rate_bpm", "bpm"),
    "PLETH_SAT_O2": ("spo2", "%"),
}

# Track codes use explicit units or were checked against their embedded units.
# Only convertible units enter the exported columns.
UNIT_ALIASES = {"/min": "rate", "1/min": "rate", "b/min": "rate", "bpm": "rate",
                "rpm": "rate", "breaths/min": "rate", "beat/min": "rate"}
UNIT_FACTORS = {("ml/min", "l/min"): 0.001, ("l", "ml"): 1000, ("kpa", "mmhg"): 7.50062,
                ("hpa", "cmh2o"): 100 / 98.0665, ("mbar", "cmh2o"): 100 / 98.0665}


def open_recording(filename, **options):
    for root in (BASE_URL, BASE_URL.replace("://", "://www.")):
        response = requests.get(root + filename, stream=True, timeout=(8, 30), **options)
        if response.ok:
            return response
        response.close()
    response.raise_for_status()


def header_tracks(filename):
    """Read the .vital track definitions at the start of the gzip stream."""
    with open_recording(filename, headers={"Range": "bytes=0-32767", "Accept-Encoding": "identity"}) as response:
        with gzip.GzipFile(fileobj=response.raw) as stream:
            if stream.read(4) != b"VITA":
                raise ValueError(f"{filename} does not have a VITA header")
            stream.read(4)
            stream.read(struct.unpack("<H", stream.read(2))[0])
            tracks = set()
            while header := stream.read(5):
                kind, size = struct.unpack("<BI", header)
                if kind == 1:  # first sample packet, after the track definitions
                    break
                packet = stream.read(size)
                if kind == 0:
                    length = struct.unpack_from("<I", packet, 4)[0]
                    tracks.add(packet[8:8 + length].decode("utf-8"))
    return tracks


def inspect_header(filename):
    try:
        return header_tracks(filename), None
    except (requests.RequestException, OSError, EOFError, ValueError, struct.error) as error:
        return set(), str(error)


def unit_factor(unit, expected):
    clean = unit.replace(" ", "").replace("₂", "2").lower()
    if UNIT_ALIASES.get(clean, clean) == UNIT_ALIASES.get(expected, expected):
        return 1.0
    return UNIT_FACTORS.get((clean, expected))


def extract(filename, folder, duration):
    path = folder / filename
    with open_recording(filename) as response:
        with path.open("wb") as output:
            shutil.copyfileobj(response.raw, output, length=1 << 20)
    try:
        recording = vitaldb.VitalFile(str(path), track_names=list(TRACKS))
        minute_values = {}
        for track in recording.trks.values():
            if track.name not in TRACKS or track.type != 2 or not track.recs:
                continue
            column, expected = TRACKS[track.name]
            factor = unit_factor(track.unit, expected)
            if factor is None:
                print(f"{filename}: skipped {track.name} with unit {track.unit!r}", flush=True)
                continue
            readings = pd.DataFrame.from_records(track.recs, columns=["dt", "val"])
            seconds = readings["dt"] - recording.dtstart
            within_recording = seconds.ge(0) & seconds.lt(duration) & np.isfinite(readings["val"])
            values = readings.loc[within_recording, "val"] * factor
            minutes = (seconds[within_recording] // 60).astype(int)
            series = values.groupby(minutes).median()
            minute_values[column] = minute_values.get(column, pd.Series(dtype=float)).combine_first(series)
    finally:
        path.unlink(missing_ok=True)

    inspired = TRACKS[INSPIRED][0]
    if inspired not in minute_values or minute_values[inspired].empty:
        return None
    frame = pd.DataFrame(minute_values).reindex(range(int(np.ceil(duration / 60))))
    if "spo2" in frame:
        oxygen = frame.pop("spo2").where(lambda values: values.between(50, 100))
        enough_data = (frame.index >= 30) & oxygen.rolling(31, min_periods=1).count().ge(15) & oxygen.notna()
        frame["spo2_slope_30min_pp_min"] = _rolling_slope(oxygen, 31).where(enough_data)
    frame = frame.reindex(columns=[column for column, _ in TRACKS.values() if column != "spo2"] +
                          ["spo2_slope_30min_pp_min"])
    tidal_liters = frame["expired_tidal_volume_ml"].where(lambda values: values > 0) / 1000
    frame["rsbi_proxy_breaths_min_l"] = frame["ventilator_respiratory_rate_breaths_min"] / tidal_liters
    frame = frame.loc[frame[inspired].ge(0)].copy()
    # Preserve the other measurements at minutes with implausible inspired volume.
    upper_mv_limit = SIGNALS["mv"][2]
    frame[inspired] = frame[inspired].where(frame[inspired].le(upper_mv_limit))
    frame.insert(0, "minute", frame.index)
    frame.insert(0, "recording_id", Path(filename).stem)
    return frame


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", type=Path, required=True, help="PhysioNet metadata.csv")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--limit", type=int, default=12)
    parser.add_argument("--candidates", type=int, default=135)
    args = parser.parse_args()

    index = pd.read_csv(args.index)
    eligible = index.loc[index.duration_minutes.ge(60) & index.n_numeric_tracks.ge(17)]
    eligible = eligible.sort_values(["file_size_mb", "session_id"]).head(args.candidates)
    eligible = eligible.loc[eligible.filename.map(lambda name: bool(re.fullmatch(r"vitals_\d+\.vital", name)))]
    selected = []
    failures = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        for row, (tracks, error) in zip(eligible.itertuples(), pool.map(inspect_header, eligible.filename)):
            if INSPIRED in tracks:
                selected.append((row, tracks))
            if error:
                failures.append((row.filename, error))
    print(f"Found {len(selected)} candidate recordings with {INSPIRED} in {len(eligible)} headers.", flush=True)
    if failures:
        print(f"{len(failures)} headers could not be read. First issue: {failures[0]}", flush=True)

    # Prioritize overlap with the respiratory shortlist, then smaller downloads.
    selected.sort(key=lambda entry: (-len(entry[1].intersection(TRACKS)), entry[0].file_size_mb))
    frames = []
    with TemporaryDirectory() as temp:
        for row, _ in selected:
            try:
                frame = extract(row.filename, Path(temp), row.duration_seconds)
            except (requests.RequestException, OSError, EOFError) as error:
                print(f"{row.filename}: {error}", flush=True)
                continue
            if frame is not None and not frame.empty:
                frames.append(frame)
                print(f"{row.filename}: {len(frame)} usable minutes", flush=True)
            if len(frames) >= args.limit:
                break
    if not frames:
        raise SystemExit("No usable recordings with inspired minute ventilation found.")

    output = pd.concat(frames, ignore_index=True).sort_values(["recording_id", "minute"])
    args.output.parent.mkdir(parents=True, exist_ok=True)
    output.to_csv(args.output, index=False, float_format="%.6g")
    print(f"{len(output):,} minutes from {len(frames)} recordings written to {args.output}")
    print(output.count().to_string())


if __name__ == "__main__":
    main()
