"""Shared definitions for the Ventilatory Failure Risk Score.

The browser and the API compute the same features in client/src/riskFeatures.js.
Keep both files in sync: signal names, units, plausibility limits, windows.

Input: one row per minute with any subset of SIGNALS (NaN when unavailable).
A live ESP32 + ventilator feed is aggregated to the same per-minute medians.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

# name: (unit, low, high) -- values outside are treated as artefact (NaN)
SIGNALS = {
    "rr": ("breaths/min", 4, 60),
    "vt": ("mL", 50, 1500),
    "mv": ("L/min", 0.5, 30),
    "etco2": ("mmHg", 10, 100),
    "pip": ("cmH2O", 3, 80),
    "pplat": ("cmH2O", 3, 70),
    "peep": ("cmH2O", 0, 30),
    "spo2": ("%", 50, 100),
    "hr": ("bpm", 25, 220),
}
DERIVED = ("rsbi", "cdyn", "dp")  # rapid shallow breathing index, compliance, driving pressure
ALL_SIGNALS = (*SIGNALS, *DERIVED)

CURRENT_MINUTES = 5      # "now" = median of the last 5 minutes
BASELINE_MINUTES = 30    # baseline = median of the 30 minutes before that
SLOPE_MINUTES = 15       # trend = least-squares slope over the last 15 minutes
MIN_POINTS = 3

FEATURE_NAMES = [
    f"{signal}_{kind}" for signal in ALL_SIGNALS for kind in ("now", "delta", "slope")
]


def clean(frame: pd.DataFrame) -> pd.DataFrame:
    """Drop implausible readings and add derived signals. Index = minute number."""
    frame = frame.copy()
    for name, (_, low, high) in SIGNALS.items():
        if name not in frame:
            frame[name] = np.nan
        values = frame[name].astype(float)
        frame[name] = values.where((values >= low) & (values <= high))
    frame["rsbi"] = frame["rr"] / (frame["vt"] / 1000)
    dp = frame["pplat"] - frame["peep"]
    frame["dp"] = dp.where((dp > 0) & (dp < 60))
    cdyn = frame["vt"] / frame["dp"]
    frame["cdyn"] = cdyn.where((cdyn > 3) & (cdyn < 200))
    return frame[list(ALL_SIGNALS)]


def _rolling_slope(series: pd.Series, window: int) -> pd.Series:
    """Least-squares slope per minute over a trailing window, ignoring NaN."""
    values = series.to_numpy(float)
    minutes = np.arange(len(values), dtype=float)
    valid = np.isfinite(values)
    x = np.where(valid, minutes, 0.0)
    y = np.where(valid, values, 0.0)
    w = valid.astype(float)

    def trailing(array):
        cumulative = np.concatenate([[0.0], np.cumsum(array)])
        index = np.arange(1, len(array) + 1)
        return cumulative[index] - cumulative[np.maximum(index - window, 0)]

    n, sx, sy = trailing(w), trailing(x), trailing(y)
    sxx, sxy = trailing(x * x), trailing(x * y)
    denominator = n * sxx - sx * sx
    with np.errstate(invalid="ignore", divide="ignore"):
        slope = (n * sxy - sx * sy) / denominator
    slope[(n < MIN_POINTS) | (denominator <= 0)] = np.nan
    return pd.Series(slope, index=series.index)


def compute_features(frame: pd.DataFrame) -> pd.DataFrame:
    """Per-minute trailing features. Row t uses only minutes <= t (no look-ahead)."""
    frame = clean(frame)
    out = {}
    for signal in ALL_SIGNALS:
        series = frame[signal]
        now = series.rolling(CURRENT_MINUTES, min_periods=2).median()
        baseline = series.shift(CURRENT_MINUTES).rolling(BASELINE_MINUTES, min_periods=MIN_POINTS * 2).median()
        out[f"{signal}_now"] = now
        out[f"{signal}_delta"] = now - baseline
        out[f"{signal}_slope"] = _rolling_slope(series, SLOPE_MINUTES)
    return pd.DataFrame(out, index=frame.index)[FEATURE_NAMES]


# ------------------------------------------------------------------ outcome labels
HYPOXAEMIA_SPO2 = 90       # SpO2 < 90 % ...
HYPOXAEMIA_MINUTES = 2     # ... for >= 2 consecutive minutes
HYPERCAPNIA_ETCO2 = 50     # EtCO2 >= 50 mmHg ...
HYPERCAPNIA_MINUTES = 3    # ... for >= 3 consecutive minutes
HORIZON_MINUTES = 60       # predict an event onset within the next 60 minutes
WARMUP_MINUTES = 15        # need some history before scoring


def _sustained(mask: pd.Series, minutes: int) -> pd.Series:
    """True for every minute of a run of consecutive True values lasting >= minutes."""
    mask = mask.fillna(False).astype(bool)
    run_id = (mask != mask.shift()).cumsum()
    length = mask.groupby(run_id).transform("size")
    return mask & (length >= minutes)


def event_mask(frame: pd.DataFrame) -> pd.Series:
    """Ventilatory failure proxy: sustained hypoxaemia or sustained hypercapnia."""
    frame = clean(frame)
    hypox = _sustained(frame["spo2"] < HYPOXAEMIA_SPO2, HYPOXAEMIA_MINUTES)
    hyperc = _sustained(frame["etco2"] >= HYPERCAPNIA_ETCO2, HYPERCAPNIA_MINUTES)
    return hypox | hyperc, hypox, hyperc


def label_windows(frame: pd.DataFrame, horizon=HORIZON_MINUTES):
    """Return (label, usable) per minute.

    label = an event starts within (t, t + horizon].
    usable = not currently in an event, not in the hour after one, warm-up done,
             and enough future follow-up observed to know the label.
    """
    event, hypox, hyperc = event_mask(frame)
    values = event.to_numpy()
    onset = values & ~np.concatenate([[False], values[:-1]])
    n = len(values)
    future_onset = np.zeros(n, bool)
    onset_positions = np.flatnonzero(onset)
    for position in onset_positions:
        future_onset[max(0, position - horizon):position] = True

    recent_event = pd.Series(values).rolling(60, min_periods=1).max().to_numpy().astype(bool)
    observed = clean(frame)[["spo2", "etco2"]].notna().any(axis=1).to_numpy()
    followed = pd.Series(observed[::-1]).rolling(horizon, min_periods=1).sum().to_numpy()[::-1]
    usable = (~recent_event) & (np.arange(n) >= WARMUP_MINUTES) & (followed >= horizon // 3)
    label = pd.Series(future_onset, index=frame.index)
    kind = pd.Series(np.where(hypox, 1, 0) + np.where(hyperc, 2, 0), index=frame.index)
    return label, pd.Series(usable, index=frame.index), kind
