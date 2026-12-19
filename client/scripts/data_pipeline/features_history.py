"""History features for Model B. Every value uses only bins completed before the decision time.

Row t carries previous_10min_* = the bin that ended at t. Rolling/expanding stats over those
columns therefore only ever see data from before t. Lags are only trusted across contiguous
10-minute steps; a gap yields NaN (LightGBM handles it, logistic needs an imputer).
"""

import numpy as np
import pandas as pd

HIST_FEATURES = [
    "previous_10min_dt_count", "previous_10min_dt_fraction",
    "previous_10min_breath_count", "previous_10min_breath_coverage_proxy",
    "lag2_dt_fraction", "lag3_dt_fraction", "lag2_dt_count",
    "roll3_dt_fraction", "roll6_dt_fraction", "ewm_dt_fraction",
    "delta_dt_fraction", "slope6_dt_fraction",
    "patient_mean_dt_fraction", "patient_ever_dt_rate",
    "bins_since_last_dt", "bin_index", "hour_of_day",
    "contiguous_prev",
]


def _slope(values):
    return np.polyfit(np.arange(len(values)), values, 1)[0]


def add_history_features(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df["_t"] = pd.to_datetime(df["decision_time_utc"], utc=True)
    df = df.sort_values(["patient_id", "_t"]).reset_index(drop=True)
    g = df.groupby("patient_id", sort=False)

    gap_min = g["_t"].diff().dt.total_seconds() / 60
    contiguous = gap_min.round().eq(10)
    df["contiguous_prev"] = contiguous.astype(float)
    # Row is two contiguous steps after the row two back.
    contiguous2 = contiguous & contiguous.groupby(df["patient_id"]).shift(1, fill_value=False)

    frac, cnt = "previous_10min_dt_fraction", "previous_10min_dt_count"
    df["lag2_dt_fraction"] = g[frac].shift(1).where(contiguous)
    df["lag3_dt_fraction"] = g[frac].shift(2).where(contiguous2)
    df["lag2_dt_count"] = g[cnt].shift(1).where(contiguous)

    df["roll3_dt_fraction"] = g[frac].transform(lambda s: s.rolling(3, min_periods=1).mean())
    df["roll6_dt_fraction"] = g[frac].transform(lambda s: s.rolling(6, min_periods=1).mean())
    df["ewm_dt_fraction"] = g[frac].transform(lambda s: s.ewm(alpha=0.4, adjust=False).mean())
    df["delta_dt_fraction"] = df[frac] - df["lag2_dt_fraction"]
    df["slope6_dt_fraction"] = g[frac].transform(
        lambda s: s.rolling(6, min_periods=3).apply(_slope, raw=True))

    df["patient_mean_dt_fraction"] = g[frac].transform(lambda s: s.expanding().mean())
    df["patient_ever_dt_rate"] = g[cnt].transform(lambda s: (s > 0).expanding().mean())

    run = (df[cnt] > 0).groupby(df["patient_id"]).cumsum()
    df["bins_since_last_dt"] = df.groupby(["patient_id", run]).cumcount().where(run > 0, 99)

    df["bin_index"] = g.cumcount()
    df["hour_of_day"] = df["_t"].dt.hour
    return df.drop(columns="_t")
