"""Development-only RAMIC-I eligibility and censoring investigation."""

from pathlib import Path
import json

import numpy as np
import pandas as pd

from .pipeline_io import sha256_file, write_json, atomic_write
from .ramic_labels import PREVIOUS_FIELDS


KEYS = ["patient_id", "decision_time_utc"]
MISMATCH = "invalid_annotation_or_breath_denominator"


def load_partition(folder, name, patients, columns=None):
    return pd.read_parquet(folder / f"{name}.parquet", columns=columns,
                           filters=[("patient_id", "in", sorted(patients))])


def split_manifest(folder):
    manifest = json.loads((folder / "patient_splits.json").read_text(encoding="utf-8"))
    lock = json.loads((folder / "test_lock.json").read_text(encoding="utf-8"))
    for key in ("dataset", "test_patients", "development_patients", "seed", "test_fraction"):
        if manifest[key] != lock[key]:
            raise ValueError(f"RAMIC-I lock and split manifest disagree on {key}")
    dev, test = set(lock["development_patients"]), set(lock["test_patients"])
    folds = {i: set(group) for i, group in manifest["grouped_cv_validation_patients"].items()}
    if dev & test or not folds or set.union(*folds.values()) != dev or sum(map(len, folds.values())) != len(dev):
        raise ValueError("RAMIC-I patient assignment is incomplete or overlapping")
    return dev, test, folds


def eligible_rows(labels, features):
    eligible = labels.loc[labels["status"].isin(["positive", "negative"])].copy()
    if (labels.loc[labels.status.eq("censored"), "target"].notna().any()
            or labels.duplicated(KEYS).any() or features.duplicated(KEYS).any()):
        raise ValueError("Invalid source rows or censored targets")
    data = eligible.merge(features, on=KEYS, validate="one_to_one", how="left")
    if (not data["valid_annotation"].all() or not data["preceded_by_contiguous_match"].all()
            or not (data["decision_time_utc"] - data["previous_bin_start_utc"]).dt.total_seconds().eq(600).all()
            or not data["target"].eq(data["DT"].gt(0).astype(int)).all()):
        raise ValueError("Target or past-bin alignment failed")
    matched_prior = data.merge(
        labels[["patient_id", "decision_time_utc", "DT", "annotation_breaths", "segment_id",
                "valid_annotation", "adequate_breath_proxy", "observed_breath_ratio"]].rename(
            columns={"decision_time_utc": "previous_bin_start_utc", "DT": "prior_dt",
                     "annotation_breaths": "prior_breaths", "segment_id": "prior_segment",
                     "valid_annotation": "prior_valid", "adequate_breath_proxy": "prior_adequate",
                     "observed_breath_ratio": "prior_ratio"}),
        on=["patient_id", "previous_bin_start_utc"], how="left", validate="one_to_one")
    if (not matched_prior.prior_segment.eq(matched_prior.segment_id).all()
            or not matched_prior.prior_valid.eq(True).fillna(False).all()
            or not matched_prior.prior_adequate.eq(True).fillna(False).all()
            or not matched_prior.prior_dt.eq(matched_prior.previous_10min_dt_count).all()
            or not matched_prior.prior_breaths.eq(matched_prior.previous_10min_breath_count).all()
            or not np.allclose(matched_prior.prior_dt / matched_prior.prior_breaths,
                               matched_prior.previous_10min_dt_fraction, rtol=0, atol=1e-12)
            or not np.allclose(matched_prior.prior_ratio.clip(upper=1),
                               matched_prior.previous_10min_breath_coverage_proxy, rtol=0, atol=1e-12)):
        raise ValueError("A feature does not match the preceding observed bin in the same segment")
    negative = data.loc[data.target.eq(0)]
    if not negative["adequate_breath_proxy"].all() or not negative["followed_by_contiguous_match"].all():
        raise ValueError("A negative bin lacks the Milestone 2 observation evidence")
    if not np.isfinite(data[list(PREVIOUS_FIELDS)].to_numpy(dtype=float)).all():
        raise ValueError("Incomplete Model B feature values on eligible bins")
    return data[[*KEYS, "target", *PREVIOUS_FIELDS]].sort_values(KEYS).reset_index(drop=True)


def patient_counts(rows):
    count = pd.crosstab(rows.patient_id, rows.status).reindex(
        columns=["positive", "negative", "censored"], fill_value=0)
    count["breath_mismatch"] = rows.reason.eq(MISMATCH).groupby(rows.patient_id).sum()
    count["total"] = count[["positive", "negative", "censored"]].sum(axis=1)
    return count.reset_index()


def group_summary(rows):
    measures = ["resp_rate", "tidal_volume", "peak_press", "respiratory_breaths",
                "annotation_breaths", "observed_breath_ratio"]
    return {
        "bins": len(rows), "patients": rows.patient_id.nunique(),
        "observed_dt_bins": int(rows.DT.notna().sum()),
        "reported_dt_positive_bins": int(rows.DT.gt(0).sum()),
        "reported_dt_positive_fraction_among_observed": float(rows.DT.dropna().gt(0).mean()),
        "median": {name: float(rows[name].median()) for name in measures},
        "missing": {name: int(rows[name].isna().sum()) for name in measures},
        "without_contiguous_prior": int((~rows.preceded_by_contiguous_match).sum()),
        "inadequate_breath_coverage_proxy": int((~rows.adequate_breath_proxy).sum()),
    }


def investigate(folder: Path, output: Path):
    dev, _, _ = split_manifest(folder)
    rows = load_partition(folder, "decisions", dev).sort_values(KEYS)
    features = load_partition(folder, "features", dev)
    eligible_rows(rows, features)
    patients = patient_counts(rows)
    mismatch = rows.reason.eq(MISMATCH)
    same_bin_difference = rows.annotation_breaths - rows.respiratory_breaths
    if not mismatch.equals(rows.source_presence.eq("both") & same_bin_difference.ne(0)):
        raise ValueError("Verify additional invalid annotation reasons before calling all exclusions mismatches")
    segment = rows.groupby("segment_id", sort=False)
    elapsed = (rows.decision_time_utc - segment.decision_time_utc.transform("min")).dt.total_seconds()
    periods = pd.cut(elapsed, [-1, 3600, 21600, 86400, np.inf], right=False,
                     labels=["first_hour", "1_to_6h", "6_to_24h", "24h_or_more"])
    time_counts = pd.crosstab(periods, mismatch).reindex(columns=[False, True], fill_value=0)
    shifted = {}
    for step in (-1, 1):
        neighbor = segment["respiratory_breaths"].shift(step)
        lagged = mismatch & neighbor.notna()
        shifted[str(step)] = {"comparable_mismatches": int(lagged.sum()),
                              "equal_neighbor_count": int((lagged & rows.annotation_breaths.eq(neighbor)).sum())}
    comparable = rows.source_presence.eq("both")
    association = pd.DataFrame({"matched_mismatch": mismatch, "reported_dt": rows.DT.gt(0)})[comparable]
    within = association.groupby(rows.patient_id).agg(
        positive_mismatch=("reported_dt", lambda x: x[mismatch.loc[x.index]].mean()),
        positive_matching=("reported_dt", lambda x: x[~mismatch.loc[x.index]].mean())).dropna()
    rates = patients.breath_mismatch / patients.total
    totals = {
        "scope": "development patients only; test rows not read",
        "inputs": {name: sha256_file(folder / name) for name in
                   ("patient_splits.json", "test_lock.json", "decisions.parquet", "features.parquet")},
        "patients": len(dev), "bins": len(rows), "censored": int(rows.status.eq("censored").sum()),
        "all_eligible": int(rows.target.notna().sum()),
        "reason_counts": rows.loc[rows.status.eq("censored"), "reason"].value_counts().to_dict(),
        "mismatch_patients": int(patients.breath_mismatch.gt(0).sum()),
        "patients_with_no_eligible_bins": int((patients.positive + patients.negative).eq(0).sum()),
        "patient_mismatch_fraction_quantiles": {str(q): float(rates.quantile(q)) for q in (0, .25, .5, .75, 1)},
        "patient_censored_fraction_quantiles": {str(q): float((patients.censored / patients.total).quantile(q))
                                               for q in (0, .25, .5, .75, 1)},
        "top_10_patients_share_of_mismatches": float(patients.breath_mismatch.nlargest(10).sum() / mismatch.sum()),
        "denominator_direction": {"annotation_greater": int((mismatch & same_bin_difference.gt(0)).sum()),
                                  "respiratory_greater": int((mismatch & same_bin_difference.lt(0)).sum()),
                                  "median_signed_difference": float(same_bin_difference[mismatch].median()),
                                  "median_absolute_difference": float(same_bin_difference[mismatch].abs().median()),
                                  "common_signed_differences": {str(k): int(v) for k,v in
                                                                same_bin_difference[mismatch].value_counts().head(8).items()}},
        "segment_elapsed": {str(i): {"rows": int(v.sum()), "mismatches": int(v[True])}
                            for i,v in time_counts.iterrows()},
        "neighbor_agreement_diagnostic_only": shifted,
        "breath_mismatch": group_summary(rows[mismatch]),
        "matched_equal_breaths": group_summary(rows[comparable & ~mismatch]),
        "eligible": group_summary(rows[rows.target.notna()]),
        "all_censored": group_summary(rows[rows.status.eq("censored")]),
        "within_patient_dt_fraction": {"comparable_patients": len(within),
                                       "mean_difference_mismatch_minus_equal": float(
                                           (within.positive_mismatch - within.positive_matching).mean())},
    }
    write_json(output / "censoring_development.json", totals)
    atomic_write(output / "censoring_by_development_patient.csv", lambda path: patients.to_csv(path, index=False))
    return totals


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    print(json.dumps(investigate(args.source, args.output), indent=2))
