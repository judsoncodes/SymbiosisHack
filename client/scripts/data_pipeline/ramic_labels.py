"""Prepare Model B target bins and earlier completed-bin baseline inputs."""

import numpy as np
import pandas as pd

from .pipeline_config import RAMIC_BIN_SECONDS


PREVIOUS_FIELDS = (
    "previous_10min_dt_count", "previous_10min_dt_fraction",
    "previous_10min_breath_count", "previous_10min_breath_coverage_proxy",
)


def baseline_inputs(data):
    # Each observation yields a feature row at its completion, independently
    # of whether a target row will exist at that clock time.
    prior = data.loc[data.valid_annotation & data.adequate_breath_proxy]
    return pd.DataFrame({
        "patient_id": prior.patient_id,
        "decision_time_utc": prior["time"] + pd.Timedelta(seconds=RAMIC_BIN_SECONDS),
        "previous_bin_start_utc": prior["time"],
        "previous_10min_dt_count": prior["DT"].astype("Int64"),
        "previous_10min_dt_fraction": prior["DT"] / prior.annotation_breaths,
        "previous_10min_breath_count": prior.annotation_breaths.astype("Int64"),
        "previous_10min_breath_coverage_proxy": prior.observed_breath_ratio.clip(upper=1),
    }).reset_index(drop=True)


def prediction_bins(data, features):
    columns = ["patient_id", "time", "respiratory_time_original", "annotation_time_original",
               "segment_id", "DT", "annotation_breaths", "respiratory_breaths",
               "resp_rate", "tidal_volume", "peak_press", "observed_breath_ratio",
               "valid_annotation", "adequate_breath_proxy", "preceded_by_contiguous_match",
               "followed_by_contiguous_match"]
    labels = data[columns].copy().rename(columns={"time": "decision_time_utc"})
    labels["source_presence"] = data["_merge"].astype(str)
    labels["bin_end_utc"] = labels.decision_time_utc + pd.Timedelta(seconds=RAMIC_BIN_SECONDS)
    previous_key = features[["patient_id", "decision_time_utc"]].assign(previous_features=True)
    labels = labels.merge(previous_key, on=["patient_id", "decision_time_utc"], how="left",
                          validate="one_to_one", sort=False)
    missing_source = labels.source_presence.ne("both")
    no_prior = labels.previous_features.isna()
    gap = ~labels.preceded_by_contiguous_match
    bad_annotation = ~labels.valid_annotation
    positive = labels["DT"].gt(0)
    no_end_bracket = ~labels.followed_by_contiguous_match
    weak_coverage = ~labels.adequate_breath_proxy
    reasons = np.select(
        [missing_source, bad_annotation, no_prior | gap, ~positive & no_end_bracket,
         ~positive & weak_coverage],
        ["missing_source_bin", "invalid_annotation_or_breath_denominator", "no_eligible_contiguous_prior",
         "no_contiguous_end_bracket", "insufficient_target_breath_proxy"],
        default="",
    )
    labels["reason"] = reasons
    labels["status"] = np.where(reasons != "", "censored", np.where(positive, "positive", "negative"))
    labels["target"] = pd.Series(pd.NA, index=labels.index, dtype="Int8")
    labels.loc[labels.status.eq("positive"), "target"] = 1
    labels.loc[labels.status.eq("negative"), "target"] = 0
    return labels.drop(columns="previous_features")
