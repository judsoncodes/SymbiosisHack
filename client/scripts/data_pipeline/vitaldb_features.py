"""Causal numeric features for Model A and a closed feature schema."""

import numpy as np

from .pipeline_config import (
    BLOCK_SECONDS, LOOKBACK_SECONDS, SPO2_CHANGE_MIN_READINGS, SPO2_SLOPE_MIN_READINGS,
    SPO2_SLOPE_MIN_SPAN, VITAL_TRACKS,
)


KEYS = ("caseid", "subjectid", "decision_s")
FEATURE_SIGNAL_MIN = {"hr": 75, "etco2": 20, "rr": 20, "mv": 20, "vt": 20, "pip": 20}
FEATURE_COLUMNS = (*[f"{signal}_median_5min" for signal in FEATURE_SIGNAL_MIN],
                   "spo2_slope_30min_pp_min", "spo2_change_30min_pp")


def feature_dictionary():
    values = {
        f"{signal}_median_5min": {
            "source_track": VITAL_TRACKS[signal][0], "unit": VITAL_TRACKS[signal][2],
            "window": "(t-300,t]", "calculation": "median of finite plausible native readings",
            "minimum_readings": count, "missing_behavior": "null", "permitted": True,
        } for signal, count in FEATURE_SIGNAL_MIN.items()
    }
    values["spo2_slope_30min_pp_min"] = {
        "source_track": VITAL_TRACKS["spo2"][0], "window": "(t-1800,t]", "unit": "pp/min",
        "calculation": "least-squares slope of native values centred by first value of the window",
        "minimum_readings": SPO2_SLOPE_MIN_READINGS, "minimum_observed_span_s": SPO2_SLOPE_MIN_SPAN,
        "missing_behavior": "null", "permitted": True,
    }
    values["spo2_change_30min_pp"] = {
        "source_track": VITAL_TRACKS["spo2"][0], "window": "(t-1800,t-1500] and (t-300,t]", "unit": "pp",
        "calculation": "difference between recent and early medians, using the same centering anchor",
        "minimum_readings_each": SPO2_CHANGE_MIN_READINGS, "missing_behavior": "null", "permitted": True,
    }
    return values


def audit_feature_columns(columns):
    """Use an exact allowlist since unrecognised columns can encode saturation or targets."""
    expected = {*KEYS, *FEATURE_COLUMNS}
    provided = set(columns)
    if provided != expected or len(columns) != len(expected):
        raise ValueError(f"Invalid Model A feature schema. Unexpected={provided - expected}, "
                         f"missing={expected - provided}")


def median_features(track, times, minimum):
    t, y = track.time[track.valid], track.values[track.valid]
    left = np.searchsorted(t, times - BLOCK_SECONDS, side="right")
    right = np.searchsorted(t, times, side="right")
    return [float(np.median(y[a:b])) if b - a >= minimum else None for a, b in zip(left, right)]


def spo2_trends(track, times):
    # Finite structural mask only. Absolute plausibility masks are applied to labels, not trends.
    keep = np.isfinite(track.values)
    t, y = track.time[keep], track.values[keep]
    left = np.searchsorted(t, times - LOOKBACK_SECONDS, side="right")
    right = np.searchsorted(t, times, side="right")
    early_end = np.searchsorted(t, times - LOOKBACK_SECONDS + BLOCK_SECONDS, side="right")
    recent_start = np.searchsorted(t, times - BLOCK_SECONDS, side="right")
    slopes, changes = [], []
    for a, b, c, d in zip(left, right, early_end, recent_start):
        slope = change = None
        if b - a >= SPO2_SLOPE_MIN_READINGS and t[b - 1] - t[a] >= SPO2_SLOPE_MIN_SPAN:
            x = t[a:b] - t[a:b].mean()
            absolute = y[a:b]
            slope = float(60 * np.dot(x, absolute - absolute[0]) / np.dot(x, x))
        if c - a >= SPO2_CHANGE_MIN_READINGS and b - d >= SPO2_CHANGE_MIN_READINGS:
            anchor = y[a]
            change = float(np.median(y[d:b] - anchor) - np.median(y[a:c] - anchor))
        slopes.append(slope)
        changes.append(change)
    return slopes, changes


def feature_rows(case, tracks, times):
    values = {f"{signal}_median_5min": median_features(tracks[signal], times, minimum)
              for signal, minimum in FEATURE_SIGNAL_MIN.items()}
    slopes, changes = spo2_trends(tracks["spo2"], times)
    values["spo2_slope_30min_pp_min"] = slopes
    values["spo2_change_30min_pp"] = changes
    audit_feature_columns([*KEYS, *values])
    return [{"caseid": case["caseid"], "subjectid": case["subjectid"], "decision_s": float(t),
             **dict(zip(values, row))} for t, row in zip(times, zip(*values.values()))]
