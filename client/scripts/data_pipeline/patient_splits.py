"""Independent patient-level test locks and grouped development folds."""

import json
import random
from collections import defaultdict

import pandas as pd

from .pipeline_config import FOLDS, SEED, TEST_FRACTION
from .pipeline_io import write_json


def lock_test(path, dataset, patients):
    ids = sorted({str(patient) for patient in patients})
    shuffled = ids.copy()
    random.Random(SEED).shuffle(shuffled)
    size = round(len(ids) * TEST_FRACTION)
    test = sorted(shuffled[:size])
    development = sorted(shuffled[size:])
    manifest = {"dataset": dataset, "seed": SEED, "test_fraction": TEST_FRACTION,
                "test_patients": test, "development_patients": development}
    if path.exists():
        if json.loads(path.read_text(encoding="utf-8")) != manifest:
            raise ValueError("Locked patient manifest differs from current cohort or configuration")
    else:
        write_json(path, manifest)
    return manifest


def grouped_folds(development, positives, negatives):
    groups = {"positive_and_negative": [], "positive_only": [], "negative_only": [], "no_labels": []}
    for patient in sorted(development):
        key = (("positive_and_negative" if patient in negatives else "positive_only") if patient in positives
               else ("negative_only" if patient in negatives else "no_labels"))
        groups[key].append(patient)
    positives = set(development) & positives
    negatives = set(development) & negatives
    count = min(FOLDS, len(positives), len(negatives))
    if count < 2:
        return {}, "Fewer than two development patients in one outcome class"
    rng = random.Random(SEED)
    assignments = defaultdict(list)
    cursor = 0
    for members in groups.values():
        rng.shuffle(members)
        for index, patient in enumerate(members):
            assignments[(cursor + index) % count].append(patient)
        cursor += len(members)
    if any(not (set(members) & positives and set(members) & negatives) for members in assignments.values()):
        return {}, "Development class coverage is inadequate in at least one grouped fold"
    limitation = None if count == FOLDS else f"Reduced to {count} folds because of class-bearing patient counts"
    return {str(fold): sorted(members) for fold, members in sorted(assignments.items())}, limitation


def partition_manifest(lock, rows, patient_col, status_col="status"):
    if not rows.empty:
        rows = rows.assign(**{patient_col: rows[patient_col].astype(str)})
    positive = set(rows.loc[rows[status_col].eq("positive"), patient_col])
    negative = set(rows.loc[rows[status_col].eq("negative"), patient_col])
    development = set(lock["development_patients"])
    test = set(lock["test_patients"])
    assert not development & test
    assert set(rows[patient_col]) <= development | test
    folds, limitation = grouped_folds(development, positive, negative)
    if folds:
        assert set().union(*(set(ids) for ids in folds.values())) == development
        assert sum(map(len, folds.values())) == len(development)
    return {**lock, "grouped_cv_seed": SEED, "grouped_cv_validation_patients": folds,
            "grouped_cv_limitation": limitation}


def report_partitions(rows, patient_col, manifest, event_counter=None):
    per_patient = {}
    for patient, group in rows.groupby(patient_col):
        counts = group.status.value_counts()
        per_patient[str(patient)] = (counts.to_dict(), len(group))

    def summary(members):
        counts = {"patients_assigned": len(members), "patients_with_rows": 0, "patients_with_positive_rows": 0,
                  "positive": 0, "negative": 0, "censored": 0, "ineligible": 0}
        for member in members:
            status, size = per_patient.get(member, ({}, 0))
            counts["patients_with_rows"] += bool(size)
            counts["patients_with_positive_rows"] += bool(status.get("positive", 0))
            for name in ("positive", "negative", "censored", "ineligible"):
                counts[name] += int(status.get(name, 0))
        if event_counter is not None:
            counts.update(event_counter(set(members)))
        return counts

    dev = manifest["development_patients"]
    return {
        "test": summary(manifest["test_patients"]),
        "development": summary(dev),
        "folds": {fold: {"validation": summary(ids), "training": summary(sorted(set(dev) - set(ids)))}
                  for fold, ids in manifest["grouped_cv_validation_patients"].items()},
    }
