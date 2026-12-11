"""Load and verify the trusted Milestone 3 release."""

import json
from pathlib import Path

import joblib
import numpy as np
from scipy.special import expit

from client.scripts.data_pipeline.pipeline_io import sha256_file
from client.scripts.data_pipeline.ramic_labels import PREVIOUS_FIELDS
from client.scripts.data_pipeline.train_milestone3_b import calibrated, raw_score


BUNDLE_SHA256 = "2d0426d740639a8adfbeb3b3a2ed7812375b9589beb700aa7b9b6050df0d3a50"
CONTRIBUTION_TOLERANCE = 1e-9
REPLAY_TOLERANCE = 1e-12


class FrozenModel:
    def __init__(self, source: Path):
        artifact = source / "frozen_predictors.joblib"
        freeze_file = source / "frozen.json"
        frozen = json.loads(freeze_file.read_text(encoding="utf-8"))
        prediction_manifest = json.loads((source / "test_predictions_manifest.json").read_text(encoding="utf-8"))
        if (frozen["artifact_sha256"] != BUNDLE_SHA256 or sha256_file(artifact) != BUNDLE_SHA256
                or prediction_manifest["freeze_sha256"] != sha256_file(freeze_file)):
            raise ValueError("Frozen artifact fingerprint mismatch")
        self.run = joblib.load(artifact)["lightgbm"]
        cfg = frozen["config"]
        self.input_digests = frozen["input_digests"]
        selected = frozen["development"]["models"]["lightgbm"]
        self.feature_order = tuple(cfg["feature_order"])
        self.threshold = self.run["threshold"]
        if (self.feature_order != PREVIOUS_FIELDS
                or tuple(self.run["predictor"].feature_name_) != self.feature_order
                or self.threshold != selected["threshold"]
                or self.run["method"] != selected["calibration_method"]
                or (self.run["method"] == "raw" and self.run["calibrator"] is not None)):
            raise ValueError("Frozen model metadata mismatch")
        metrics = json.loads((source / "locked_test_metrics.json").read_text(encoding="utf-8"))
        point = metrics["models"]["lightgbm"]["point"]
        if round(point["false_alerts_per_patient_day"], 2) != 10.76 or point["false_alerts"] != 1031:
            raise ValueError("Unexpected frozen evaluation metrics")
        self.metadata = {
            "version": "milestone3-lightgbm",
            "claim": "retrospective_research_only",
            "target": "Double-trigger presence in the upcoming 10-minute bin",
            "horizon_seconds": 600,
            "lookback_seconds": 600,
            "feature_order": self.feature_order,
            "calibration": self.run["method"],
            "threshold": self.threshold,
            "evaluation": {
                "false_alerts_per_scored_patient_day": round(point["false_alerts_per_patient_day"], 2),
                "false_alerts": point["false_alerts"],
                "scored_patient_days": metrics["scored_patient_days"],
                "eligible_bins": metrics["bins"],
                "scored_patients": metrics["patients"],
                "auroc": point["auroc"],
                "auprc": point["auprc"],
                "sensitivity": point["sensitivity"],
                "precision": point["precision"],
            },
        }

    def score(self, features):
        x = features.loc[:, list(self.feature_order)].astype(float)
        if len(x) != 1 or not np.isfinite(x.to_numpy()).all():
            raise ValueError("Unavailable features")
        predictor = self.run["predictor"]
        raw = raw_score("lightgbm", predictor, x)
        probability = float(calibrated(self.run["method"], self.run["calibrator"], raw)[0])
        return {
            "probability": probability,
            "threshold": self.threshold,
            "alert": probability >= self.threshold,
            "features": {name: float(x.iloc[0][name]) for name in self.feature_order},
            "contributions": self.contributions(predictor, x, raw[0]),
        }

    def contributions(self, predictor, x, raw_probability):
        try:
            values = np.asarray(predictor.predict(x, pred_contrib=True), dtype=float)[0]
            raw_score_value = float(predictor.predict(x, raw_score=True)[0])
        except (AttributeError, TypeError, ValueError, RuntimeError):
            return {"status": "unavailable"}
        if (len(values) != len(self.feature_order) + 1 or not np.isfinite(values).all()
                or not np.isclose(values.sum(), raw_score_value, rtol=0, atol=CONTRIBUTION_TOLERANCE)
                or not np.isclose(expit(raw_score_value), raw_probability, rtol=0, atol=CONTRIBUTION_TOLERANCE)):
            return {"status": "unavailable"}
        return {
            "status": "available", "scale": "raw_log_odds_before_calibration",
            "base_value": float(values[-1]), "raw_output": raw_score_value,
            "values": {name: float(value) for name, value in zip(self.feature_order, values[:-1])},
        }
