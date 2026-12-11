"""Milestone 4 parity uses the frozen, archived test scores without fitting a model."""

from copy import deepcopy
from datetime import timedelta, datetime
import math
import unittest

from fastapi.testclient import TestClient
import pandas as pd
from scipy.special import expit

from client.scripts.data_pipeline.milestone3_censoring import load_partition
from client.scripts.data_pipeline.ramic_labels import PREVIOUS_FIELDS, baseline_inputs
from client.scripts.data_pipeline.train_milestone3_b import score_frame
from server.model_b.app import app, PIPELINE, create_app
from server.model_b.frozen import REPLAY_TOLERANCE, CONTRIBUTION_TOLERANCE


API = "/v1/model-b"


class ReplayTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)
        cls.client.__enter__()
        cls.addClassCleanup(cls.client.__exit__, None, None, None)
        ready = cls.client.get("/ready")
        if ready.status_code != 200:
            raise AssertionError(ready.json())
        cls.catalog = cls.client.get(API + "/replay").json()["patients"]
        cls.first = cls.catalog[0]
        cls.second = cls.catalog[1]

    def completed(self, patient, session, timestamp):
        return self.client.post(API + "/observations", json={
            "schema_version": "ramic-replay.v1", "patient_id": patient["patient_id"],
            "session_id": session, "timestamp": timestamp,
        })

    def assert_no_score(self, row):
        self.assertEqual(row["status"], "insufficient_data")
        self.assertTrue(row["reason"])
        for field in ("probability", "threshold", "alert", "features", "contributions"):
            self.assertNotIn(field, row)

    def test_locked_examples_match_offline_features_and_scores(self):
        frozen = app.state.replay.model
        prepared = PIPELINE / "milestone2" / "model_b"
        ids = [case["patient_id"] for case in self.catalog]
        decisions = load_partition(prepared, "decisions", ids)
        regenerated = baseline_inputs(decisions.rename(columns={"decision_time_utc": "time"}))
        prepared_features = load_partition(prepared, "features", ids)
        keys = ["patient_id", "decision_time_utc"]
        regenerated = regenerated.sort_values(keys).reset_index(drop=True)
        prepared_features = prepared_features.sort_values(keys).reset_index(drop=True)
        pd.testing.assert_frame_equal(regenerated, prepared_features)
        eligible = decisions.loc[decisions.status.isin(["positive", "negative"]), [*keys, "target"]]
        offline = eligible.merge(regenerated, on=keys, validate="one_to_one")
        rerun = score_frame(offline, {"lightgbm": frozen.run}, {"feature_order": list(PREVIOUS_FIELDS)})
        reference = rerun.set_index(keys)
        saved = pd.read_parquet(PIPELINE / "milestone3" / "model_b" / "test_predictions.parquet",
                                filters=[("patient_id", "in", ids)]).set_index(keys)
        inputs = regenerated.set_index(keys)
        targets = decisions.set_index(keys)
        scored = censored = 0
        worst = raw_error = 0.0
        for case in self.catalog:
            stamp = case["first_timestamp"]
            for position in range(1, case["observations"] + 1):
                response = self.completed(case, "equivalence", stamp)
                self.assertEqual(response.status_code, 200, response.text)
                row = response.json()
                self.assertEqual(row["position"], position)
                when = pd.Timestamp(row["timestamp"])
                key = case["patient_id"], when
                self.assertEqual(row["prediction_horizon"]["seconds"], 600)
                if key in reference.index:
                    self.assertEqual(row["status"], "scored", row)
                if row["status"] == "scored":
                    scored += 1
                    self.assertEqual(list(row["features"]), list(PREVIOUS_FIELDS))
                    for name in PREVIOUS_FIELDS:
                        self.assertAlmostEqual(row["features"][name], inputs.loc[key, name], delta=REPLAY_TOLERANCE)
                    expected = reference.loc[key, "lightgbm"]
                    worst = max(worst, abs(row["probability"] - expected),
                                abs(row["probability"] - saved.loc[key, "lightgbm"]))
                    self.assertLessEqual(worst, REPLAY_TOLERANCE)
                    self.assertEqual(row["alert"], bool(expected >= frozen.threshold))
                    self.assertEqual(row["threshold"], frozen.threshold)
                    c = row["contributions"]
                    self.assertEqual(c["status"], "available")
                    raw_error = max(raw_error, abs(c["base_value"] + math.fsum(c["values"].values()) - c["raw_output"]))
                    self.assertLessEqual(raw_error, CONTRIBUTION_TOLERANCE)
                    self.assertAlmostEqual(expit(c["raw_output"]), row["probability"], delta=CONTRIBUTION_TOLERANCE)
                else:
                    censored += 1
                    self.assert_no_score(row)
                    if key in targets.index and targets.loc[key, "status"] == "censored":
                        self.assertNotIn(key, reference.index)
                stamp = row["next_timestamp"]
            self.assertIsNone(stamp)
        self.assertGreater(scored, 0)
        self.assertGreater(censored, 0)
        print(f"Replay parity: {scored} scored, {censored} unscored. Max probability difference={worst:.3g}, "
              f"max contribution residual={raw_error:.3g}")

    def test_recorded_gap_and_ineligible_previous_bin(self):
        stamp = self.first["first_timestamp"]
        first = self.completed(self.first, "gap", stamp).json()
        self.assertEqual(first["reason"], "recording_gap")
        self.assert_no_score(first)
        second = self.completed(self.first, "gap", first["next_timestamp"]).json()
        self.assertGreater(second["recording_gap_seconds"], 0)
        self.assertEqual(second["reason"], "insufficient_previous_breath_coverage")
        self.assert_no_score(second)

    def test_missing_and_lookback_fail_closed(self):
        engine = app.state.replay
        rows = engine.excerpts[self.first["patient_id"]]
        current, upcoming = rows[2:4]
        missing = {**current, "source_presence": "left_only", "DT": None}
        self.assertEqual(engine.predict(missing, upcoming)["reason"], "missing_source_bin")
        invalid = {**current, "valid_annotation": False}
        self.assertEqual(engine.predict(invalid, upcoming)["reason"], "invalid_annotation_or_breath_denominator")
        unobserved = {**current, "observed_breath_ratio": float("nan")}
        self.assert_no_score(engine.predict(unobserved, upcoming))
        self.assert_no_score(engine.predict(current, {**upcoming, "status": "censored", "reason": "censored_target_bin"}))

    def test_duplicate_out_of_order_skipping_and_bad_timestamp(self):
        stamp = self.first["first_timestamp"]
        first = self.completed(self.first, "sequence", stamp)
        self.assertEqual(first.status_code, 200)
        self.assertEqual(self.completed(self.first, "sequence", stamp).status_code, 409)
        previous = (datetime.fromisoformat(stamp) - timedelta(minutes=10)).isoformat()
        self.assertEqual(self.completed(self.first, "sequence", previous).status_code, 409)
        self.assertEqual(self.completed(self.first, "new-session", first.json()["next_timestamp"]).status_code, 409)
        self.assertEqual(self.completed(self.first, "sequence", "2128-01-01T00:00:00").status_code, 422)
        second = self.completed(self.first, "sequence", first.json()["next_timestamp"])
        self.assertEqual(second.json()["position"], 2)

    def test_sessions_patients_and_reset_are_isolated(self):
        start = self.first["first_timestamp"]
        first = self.completed(self.first, "reset-session", start).json()
        self.assertEqual(self.completed(self.first, "reset-session", first["next_timestamp"]).json()["position"], 2)
        self.assertEqual(self.completed(self.first, "other-session", start).json()["position"], 1)
        self.assertEqual(self.completed(self.second, "reset-session",
                                        self.second["first_timestamp"]).json()["position"], 1)
        response = self.client.post(API + "/reset", json={
            "patient_id": self.first["patient_id"], "session_id": "reset-session",
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["next_timestamp"], start)
        self.assertEqual(first, self.completed(self.first, "reset-session", start).json())

    def test_sensor_schema_and_replay_are_independent(self):
        item = {"schema_version": "esp32-observation.v1", "source": "esp32",
                "patient_id": self.first["patient_id"], "session_id": "sensor-test", "device_id": "test-node",
                "timestamp": "2026-12-11T10:00:00Z",
                "signals": {"spo2": {"value": 97, "unit": "%", "quality": "valid"},
                            "airway_pressure": {"value": None, "unit": "cmH2O", "quality": "missing"}}}
        endpoint = "/v1/esp32/observations"
        accepted = self.client.post(endpoint, json=item)
        self.assertEqual(accepted.status_code, 202, accepted.text)
        self.assertEqual(accepted.json()["inference_status"], "insufficient_data")
        self.assertNotIn("probability", accepted.json())
        self.assertEqual(self.client.post(endpoint, json=item).status_code, 409)
        self.assertEqual(self.client.post(endpoint, json={**item, "timestamp": "2026-12-11T09:59:59Z"}).status_code, 409)
        for bad in ({"unit": "mL"}, {"value": True}, {"value": None}, {"value": 200}, {"quality": "missing"}):
            malformed = deepcopy(item)
            malformed["signals"]["spo2"].update(bad)
            self.assertEqual(self.client.post(endpoint, json=malformed).status_code, 422)
        self.assertEqual(self.client.post(API + "/observations", json=item).status_code, 422)
        row = self.completed(self.first, "sensor-test", self.first["first_timestamp"])
        self.assertEqual(row.json()["position"], 1)

    def test_unavailable_model_returns_generic_readiness(self):
        with TestClient(create_app(frozen_dir=PIPELINE / "missing-model-fixture")) as client:
            self.assertEqual(client.get("/health").status_code, 200)
            self.assertEqual(client.get("/ready").status_code, 503)
            self.assertNotIn("missing-model-fixture", client.get("/ready").text)


if __name__ == "__main__":
    unittest.main()
