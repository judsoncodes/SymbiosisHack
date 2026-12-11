"""Freeze VitalDB subject assignments and summarize outcomes after preparation."""

import argparse
from collections import Counter
from pathlib import Path

import pandas as pd

from .patient_splits import lock_test, partition_manifest, report_partitions
from .pipeline_config import MIN_STRICT_EVENTS, MIN_STRICT_PATIENTS
from .pipeline_io import write_json
from .vitaldb_features import FEATURE_COLUMNS, KEYS, audit_feature_columns
from .vitaldb_scan import load_cases


def exclusion_counts(events, column):
    return dict(Counter(reason for codes in events[column].dropna() for reason in codes.split("|") if reason))


def event_summary(ledger, decisions, policy):
    labeled = ledger.loc[ledger[policy + "_eligible"]]
    positive = labeled.loc[labeled.event_id.isin(decisions.event_id.dropna())]
    return {
        "raw_episodes": len(ledger),
        "raw_patients": ledger.subjectid.nunique(),
        "eligible_episodes": len(labeled),
        "eligible_patients": labeled.subjectid.nunique(),
        "positively_linked_episodes": len(positive),
        "positively_linked_patients": positive.subjectid.nunique(),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--lock-only", action="store_true")
    args = parser.parse_args()
    cases = load_cases(args.root)
    lock = lock_test(args.output / "test_lock.json", "VitalDB 1.0.0", cases.subjectid)
    if args.lock_only:
        print(f"Locked {len(lock['test_patients']):,} test subjects before evaluation.")
        return

    ledger = pd.read_parquet(args.output / "event_ledger.parquet")
    decisions = pd.read_parquet(args.output / "decisions.parquet")
    features = pd.read_parquet(args.output / "features.parquet")
    if ledger.empty:
        ledger = ledger.reindex(columns=["subjectid", "event_id", "strict_eligible", "lenient_eligible",
                                         "strict_exclusion_reasons", "lenient_exclusion_reasons"])
        ledger[["strict_eligible", "lenient_eligible"]] = ledger[["strict_eligible", "lenient_eligible"]].astype(bool)
    if decisions.empty:
        decisions = decisions.reindex(columns=[*KEYS, "policy", "status", "target", "reason", "event_id"])
    if features.empty:
        features = features.reindex(columns=[*KEYS, *FEATURE_COLUMNS])
    audit_feature_columns(features.columns)
    all_null_keys = features.loc[features[list(FEATURE_COLUMNS)].isna().all(axis=1), list(KEYS)]
    strict_rows = decisions.loc[decisions.policy.eq("strict")]
    strict_events = event_summary(ledger, strict_rows, "strict")
    meets_ledger_gate = (strict_events["eligible_episodes"] >= MIN_STRICT_EVENTS and
                         strict_events["eligible_patients"] >= MIN_STRICT_PATIENTS)
    meets_prediction_gate = (strict_events["positively_linked_episodes"] >= MIN_STRICT_EVENTS and
                             strict_events["positively_linked_patients"] >= MIN_STRICT_PATIENTS)
    if meets_ledger_gate and meets_prediction_gate:
        manifest = partition_manifest(lock, strict_rows, "subjectid")
    else:
        manifest = {
            **lock, "grouped_cv_seed": lock["seed"], "grouped_cv_validation_patients": {},
            "grouped_cv_limitation": "Strict eligible or prediction-linked events fall below the feasibility gate",
        }
    write_json(args.output / "patient_splits.json", manifest)
    result = {"dataset_patients": cases.subjectid.nunique(), "dataset_cases": len(cases), "policies": {}}
    for policy in ("strict", "lenient"):
        rows = decisions.loc[decisions.policy.eq(policy)]
        event_counts = event_summary(ledger, rows, policy)
        all_null_labeled = rows.loc[rows.target.notna()].merge(all_null_keys, on=list(KEYS),
                                                              validate="one_to_one")
        def for_patients(members):
            return event_summary(ledger.loc[ledger.subjectid.astype(str).isin(members)],
                                 rows.loc[rows.subjectid.astype(str).isin(members)], policy)
        result["policies"][policy] = {
            **event_counts,
            "episode_exclusions_by_reason": exclusion_counts(ledger, policy + "_exclusion_reasons"),
            "all_decisions_by_status": rows.status.value_counts().to_dict(),
            "labeled_decisions_without_features": all_null_labeled.status.value_counts().to_dict(),
            "decision_reasons": rows.reason.value_counts().to_dict(),
            "partitions": report_partitions(rows, "subjectid", manifest, for_patients),
        }
    result["strict_ledger_feasibility"] = meets_ledger_gate
    result["strict_prediction_feasibility"] = meets_prediction_gate
    result["grouped_cv_limitation"] = manifest["grouped_cv_limitation"]
    write_json(args.output / "summary.json", result)
    print("VitalDB cohorts:", result["dataset_patients"], "subjects,", result["dataset_cases"], "cases")
    for policy, report in result["policies"].items():
        print(policy, report["eligible_episodes"], "episodes,", report["eligible_patients"], "subjects,",
              report["positively_linked_episodes"], "prediction-linked;", report["all_decisions_by_status"])


if __name__ == "__main__":
    main()
