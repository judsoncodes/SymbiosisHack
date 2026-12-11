"""Prepare native Model B bins and freeze RAMIC-I patient partitions."""

import argparse
import platform
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow

from .patient_splits import lock_test, partition_manifest, report_partitions
from .pipeline_config import RAMIC_UNITS, configuration
from .pipeline_io import sha256_file, write_json, write_table
from .ramic_labels import PREVIOUS_FIELDS, baseline_inputs, prediction_bins
from .ramic_loader import FILES, load_ramic


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    source = load_ramic(args.root)
    lock = lock_test(args.output / "test_lock.json", "RAMIC-I v3.0", source.patient_id)

    features = baseline_inputs(source)
    labels = prediction_bins(source, features)
    manifest = partition_manifest(lock, labels, "patient_id")
    write_json(args.output / "patient_splits.json", manifest)
    metadata = {
        "source_root": str(args.root.resolve()),
        "inputs": {name: sha256_file(args.root / name) for name in (*FILES, "RAMIC_codebook.tab", "readme_RAMIC.txt")},
        "implementation": {name: sha256_file(Path(__file__).with_name(name)) for name in
                           ("ramic_loader.py", "ramic_labels.py", "ramic_splits.py", "patient_splits.py",
                            "pipeline_config.py", "pipeline_io.py")},
        "python": platform.python_version(),
        "packages": {"numpy": np.__version__, "pandas": pd.__version__, "pyarrow": pyarrow.__version__},
        "units": RAMIC_UNITS, "configuration": configuration(), "feature_columns": PREVIOUS_FIELDS,
    }
    write_json(args.output / "source_manifest.json", metadata)
    write_table(args.output / "decisions.parquet", labels)
    write_table(args.output / "features.parquet", features)

    summary = {
        "source_patients": source.patient_id.nunique(),
        "respiratory_count": int(source["_merge"].ne("right_only").sum()),
        "annotation_count": int(source["_merge"].ne("left_only").sum()),
        "matched_bins": int(source["_merge"].eq("both").sum()),
        "raw_annotated_double_triggers": int(source.DT.sum()),
        "raw_positive_annotation_bins": int(source.DT.gt(0).sum()),
        "eligible_annotated_double_triggers": int(labels.loc[labels.status.eq("positive"), "DT"].sum()),
        "eligible_positive_annotation_bins": int(labels.status.eq("positive").sum()),
        "source_continuity_segments": source.segment_id.nunique(),
        "baseline_rows": len(features),
        "decision_counts": labels.status.value_counts().to_dict(),
        "censor_counts_by_reason": labels.loc[labels.status.eq("censored"), "reason"].value_counts().to_dict(),
        "partitions": report_partitions(labels, "patient_id", manifest),
        "grouped_cv_limitation": manifest["grouped_cv_limitation"],
    }
    write_json(args.output / "summary.json", summary)
    print("RAMIC-I", summary["source_patients"], "patients,", summary["raw_annotated_double_triggers"],
          "reported DT counts,", summary["decision_counts"])


if __name__ == "__main__":
    main()
