"""Trusted RAMIC-I excerpts and sequential, isolated replay cursors."""

from dataclasses import dataclass
from datetime import timedelta
import json
from threading import Lock

from fastapi import HTTPException
import pandas as pd

from client.scripts.data_pipeline.milestone3_censoring import split_manifest
from client.scripts.data_pipeline.pipeline_io import sha256_file
from client.scripts.data_pipeline.ramic_labels import baseline_inputs
from client.scripts.data_pipeline.ramic_loader import read_source


BIN = timedelta(minutes=10)
EXCERPT_SIZE = 24
EXCERPTS = 3
SELECTION_LABEL = "Selected test-set illustrations — not independent performance evidence."
SCORED_TARGETS = {"positive", "negative"}
MEASUREMENTS = {
    "resp_rate": ("Respiratory rate", "breaths/min", "recorded_summary"),
    "tidal_volume": ("Tidal volume", "mL", "recorded_summary"),
    "peak_press": ("Peak airway pressure", "cmH₂O", "recorded_summary"),
    "sp02": ("SpO₂", "%", "recorded_summary"),
    "heart_rate": ("Heart rate", "bpm", "recorded_summary"),
    "DT": ("Double-trigger count", "events/10 min", "algorithm_derived"),
    "annotation_breaths": ("Asynchrony-table breaths", "breaths/10 min", "algorithm_derived"),
    "respiratory_breaths": ("Respiratory-table breaths", "breaths/10 min", "algorithm_derived"),
}


def load_excerpts(prepared, ramic, frozen):
    if any(sha256_file(prepared / name) != digest for name, digest in frozen.input_digests.items()):
        raise ValueError("Prepared RAMIC-I input changed since freeze")
    _, test, _ = split_manifest(prepared)
    columns = ["patient_id", "decision_time_utc", "bin_end_utc", "segment_id",
               "status", "reason", "source_presence", "valid_annotation",
               "adequate_breath_proxy", "observed_breath_ratio",
               *[key for key in MEASUREMENTS if key not in ("sp02", "heart_rate")]]
    locked = pd.read_parquet(prepared / "decisions.parquet", columns=columns,
                             filters=[("patient_id", "in", sorted(test))])
    if locked.duplicated(["patient_id", "decision_time_utc"]).any():
        raise ValueError("Invalid replay source times")
    chosen = {}
    for patient, group in locked.sort_values(["patient_id", "decision_time_utc"]).groupby("patient_id"):
        if len(group) <= EXCERPT_SIZE:
            continue
        window = group.iloc[:EXCERPT_SIZE + 1].copy()
        eligible = []
        for current, following in zip(window.itertuples(), window.iloc[1:].itertuples()):
            eligible.append(following.decision_time_utc == current.bin_end_utc
                            and following.segment_id == current.segment_id
                            and following.status in SCORED_TARGETS)
        if any(eligible) and not all(eligible):
            chosen[patient] = window
        if len(chosen) == EXCERPTS:
            break
    if len(chosen) != EXCERPTS:
        raise ValueError("Replay selection has insufficient locked excerpts")

    raw = ramic / "ramic_respiratorydata.tab"
    source = json.loads((prepared / "source_manifest.json").read_text(encoding="utf-8"))
    if sha256_file(raw) != source["inputs"][raw.name]:
        raise ValueError("RAMIC-I display source changed from preparation")
    supplemental = read_source(raw, "respiratory", ("sp02", "heart_rate"))
    supplemental = supplemental.loc[supplemental.patient_id.isin(chosen), ["patient_id", "time", "sp02", "heart_rate"]]
    supplemental = supplemental.rename(columns={"time": "decision_time_utc"})
    excerpts = {}
    for patient, window in chosen.items():
        data = window.merge(supplemental, on=["patient_id", "decision_time_utc"],
                            how="left", validate="one_to_one", sort=False)
        # The extra final record supplies only the retrospective gate at the last decision.
        excerpts[patient] = data.to_dict("records")
    return excerpts


@dataclass
class Cursor:
    index: int = 0
    last_timestamp: object = None


def observation(row):
    return {
        "start": row["decision_time_utc"].isoformat(),
        "end": row["bin_end_utc"].isoformat(),
        "source_presence": row["source_presence"],
        "valid_annotation": bool(row["valid_annotation"]),
        "adequate_breath_proxy": bool(row["adequate_breath_proxy"]),
        "measurements": [{
            "key": key, "label": label, "unit": unit, "provenance": provenance,
            "value": float(row[key]) if pd.notna(row[key]) else None,
        } for key, (label, unit, provenance) in MEASUREMENTS.items()],
    }


class Replay:
    def __init__(self, excerpts, model):
        self.excerpts = excerpts
        self.model = model
        self.cursors = {}
        self.lock = Lock()

    def catalog(self):
        return {
            "label": SELECTION_LABEL,
            "patients": [{
                "patient_id": patient, "observations": len(rows) - 1,
                "first_timestamp": rows[0]["bin_end_utc"].isoformat(),
            } for patient, rows in self.excerpts.items()],
        }

    def reset(self, session):
        rows = self.excerpts.get(session.patient_id)
        if rows is None:
            raise HTTPException(404, "Unknown replay patient")
        with self.lock:
            self.cursors.pop((session.patient_id, session.session_id), None)
        return {"status": "reset", "next_timestamp": rows[0]["bin_end_utc"].isoformat()}

    def advance(self, request):
        rows = self.excerpts.get(request.patient_id)
        if rows is None:
            raise HTTPException(404, "Unknown replay patient")
        key = (request.patient_id, request.session_id)
        with self.lock:
            cursor = self.cursors.get(key, Cursor())
            if cursor.last_timestamp is not None and request.timestamp <= cursor.last_timestamp:
                raise HTTPException(409, "Duplicate or out-of-order completed observation")
            if cursor.index >= len(rows) - 1:
                raise HTTPException(409, "Replay is complete. Reset to start again")
            current, upcoming = rows[cursor.index:cursor.index + 2]
            if request.timestamp != current["bin_end_utc"]:
                raise HTTPException(409, "Expected the next completed replay observation")
            if key not in self.cursors and len(self.cursors) >= 512:
                raise HTTPException(429, "Replay session capacity reached")
            response = self.predict(current, upcoming)
            cursor.index += 1
            cursor.last_timestamp = request.timestamp
            self.cursors[key] = cursor
            gap = (current["decision_time_utc"] - rows[cursor.index - 2]["bin_end_utc"]) if cursor.index > 1 else None
            return {
                **response,
                "patient_id": request.patient_id,
                "session_id": request.session_id,
                "timestamp": current["bin_end_utc"].isoformat(),
                "prediction_horizon": {
                    "start": current["bin_end_utc"].isoformat(),
                    "end": (current["bin_end_utc"] + BIN).isoformat(),
                    "seconds": 600,
                },
                "observation": observation(current),
                "recording_gap_seconds": max(0, int(gap.total_seconds())) if gap is not None else 0,
                "next_timestamp": upcoming["bin_end_utc"].isoformat() if cursor.index < len(rows) - 1 else None,
                "position": cursor.index,
                "total": len(rows) - 1,
            }

    def predict(self, current, upcoming):
        def insufficient(reason):
            return {"status": "insufficient_data", "reason": reason}

        if current["source_presence"] != "both":
            return insufficient("missing_source_bin")
        if upcoming["decision_time_utc"] != current["bin_end_utc"]:
            return insufficient("recording_gap")
        if upcoming["segment_id"] != current["segment_id"]:
            return insufficient("discontinuous_source_segment")
        if not current["valid_annotation"]:
            return insufficient("invalid_annotation_or_breath_denominator")
        if not current["adequate_breath_proxy"]:
            return insufficient("insufficient_previous_breath_coverage")
        # This gate is hindsight metadata for the historical demonstration only.
        # Upcoming annotation counts and measurements never enter baseline_inputs.
        if upcoming["status"] not in SCORED_TARGETS:
            return insufficient(upcoming["reason"] or "censored_target_bin")
        frame = pd.DataFrame([{**current, "time": current["decision_time_utc"]}])
        features = baseline_inputs(frame)
        if features.empty or features[list(self.model.feature_order)].isna().any(axis=None):
            return insufficient("missing_training_features")
        return {"status": "scored", "reason": None, **self.model.score(features)}
