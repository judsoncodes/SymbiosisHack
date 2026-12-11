"""Artificial unit-test fixtures only. No clinical data or trained models."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np
import pandas as pd

from client.scripts.data_pipeline.patient_splits import lock_test, partition_manifest
from client.scripts.data_pipeline.pipeline_config import LENIENT, POLICIES
from client.scripts.data_pipeline.ramic_labels import baseline_inputs, prediction_bins
from client.scripts.data_pipeline.ramic_loader import synchronize
from client.scripts.data_pipeline.vitaldb_events import (
    Run, event_rows, intervals, low_runs, merge_runs, phase_at, phase_bounds,
)
from client.scripts.data_pipeline.vitaldb_features import (
    FEATURE_COLUMNS, KEYS, audit_feature_columns, median_features, spo2_trends,
)
from client.scripts.data_pipeline.vitaldb_labels import classify, decision_times
from client.scripts.data_pipeline.vitaldb_scan import Track


CASE = {"caseid": 1, "subjectid": 1, "casestart": 0, "caseend": 8000,
        "anestart": -100, "aneend": 7800, "opstart": 600, "opend": 7000}


def track(time, values, bounds=(50, 100)):
    values = np.array(values, dtype=float, copy=True)
    return Track(np.asarray(time, dtype=float), values,
                 np.isfinite(values) & (values >= bounds[0]) & (values <= bounds[1]))


def artificial_ramic(offsets, counts):
    times = pd.Timestamp("2100-01-01", tz="UTC") + pd.to_timedelta(offsets, unit="m")
    resp = pd.DataFrame({"patient_id": "fixture", "time": times, "resp_rate": 10, "tidal_volume": 350,
                         "peak_press": 20, "respiratory_breaths": 100, "respiratory_time_original": "fixture"})
    annotation = pd.DataFrame({"patient_id": "fixture", "time": times, "annotation_breaths": 100,
                               "DT": counts, "annotation_time_original": "fixture"})
    return synchronize(resp, annotation)


class VitalEvents(unittest.TestCase):
    def test_sixty_seconds_requires_elapsed_native_time(self):
        t = np.arange(1000, 1062, 2)
        o = track(t, np.full(len(t), 88))
        run, = low_runs(o, LENIENT.gap)
        self.assertEqual(run.end - run.start, 60)
        short, = low_runs(track(t[:-1], o.values[:-1]), LENIENT.gap)
        self.assertEqual(short.end - short.start, 58)

    def test_merge_below_fifteen_minutes(self):
        a, b = Run(0, 30, 0, 60), Run(31, 61, 959, 1019)
        self.assertEqual(merge_runs([a, b]), [[a, b]])

    def test_exact_fifteen_minute_gap_is_separate(self):
        a, b = Run(0, 30, 0, 60), Run(31, 61, 960, 1020)
        self.assertEqual(merge_runs([a, b]), [[a], [b]])

    def test_absent_and_implausible_readings_split_runs(self):
        t = np.arange(0, 82, 2)
        values = np.full(len(t), 88.0)
        values[20] = 0
        runs = low_runs(track(t, values), LENIENT.gap)
        self.assertEqual([(r.start, r.end) for r in runs], [(0, 38), (42, 80)])
        keep = (t < 38) | (t > 44)
        self.assertEqual(len(low_runs(track(t[keep], values[keep]), LENIENT.gap)), 2)

    def test_observed_emergence_is_lenient_only(self):
        t = np.arange(7010, 7076, 2)
        values = np.full(len(t), 88.0)
        values[[0, -1]] = 95
        o = track(t, values)
        supports = {p.name: intervals(o, p.gap) for p in POLICIES}
        event, = event_rows(CASE, o, track([], []), "fixture", supports)[0]
        self.assertEqual(event["phase_start"], "emergence_proxy")
        self.assertFalse(event["strict_eligible"])
        self.assertTrue(event["lenient_eligible"])
        self.assertIn("outside_operative_maintenance", event["strict_exclusion_reasons"])
        self.assertIsNone(phase_bounds({**CASE, "opend": np.nan}, "maintenance"))
        self.assertEqual(phase_at({**CASE, "opend": np.nan}, 7100), "ambiguous")


class VitalFeatures(unittest.TestCase):
    def test_past_only_trends_and_medians(self):
        t = np.arange(0, 1804, 2)
        y = 94 - t / 1800
        a = track(t, y)
        y[-1] = 60  # measurement after the decision
        b = track(t, y)
        np.testing.assert_allclose(spo2_trends(a, np.array([1800])),
                                   spo2_trends(b, np.array([1800])))
        self.assertEqual(median_features(a, np.array([1800]), 20),
                         median_features(b, np.array([1800]), 20))

    def test_no_future_interpolation(self):
        o = track([0, 120], [92, 85])
        self.assertEqual(median_features(o, np.array([60]), 2), [None])
        self.assertEqual(spo2_trends(o, np.array([60])), ([None], [None]))

    def test_spo2_absolute_feature_rejected(self):
        audit_feature_columns([*KEYS, *FEATURE_COLUMNS])
        for extra in ("spo2_now", "min_spo2", "spo2_baseline", "renamed_absolute_feature", "target"):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                audit_feature_columns([*KEYS, *FEATURE_COLUMNS, extra])

    def test_trends_with_identical_timestamps_are_offset_invariant(self):
        t = np.arange(0, 1802, 2)
        values = 90 - t / 1800
        np.testing.assert_allclose(spo2_trends(track(t, values), np.array([1800])),
                                   spo2_trends(track(t, values + 13), np.array([1800])), atol=1e-12)


class VitalLabels(unittest.TestCase):
    def label(self, t, events=(), support=((0, 8000),), case=CASE):
        return classify(case, t, t + 3600, phase_bounds(case, "maintenance"), events,
                        "strict_eligible", [], np.asarray(support).reshape(-1, 2))

    def event(self, start, end, eligible=True):
        return {"start_s": start, "end_s": end, "strict_eligible": eligible, "event_id": "fixture"}

    def test_missing_followup_is_not_negative(self):
        outcome = self.label(900, support=((0, 2100), (2200, 8000)))
        self.assertEqual(outcome[:3], ("censored", "insufficient_horizon_observation", None))

    def test_during_event_exclusion(self):
        outcome = self.label(1000, [self.event(940, 1050)])
        self.assertEqual(outcome[:3], ("ineligible", "during_event", None))

    def test_fifteen_minute_post_event_boundary(self):
        event = self.event(650, 700)
        self.assertEqual(self.label(1599, [event])[:2], ("ineligible", "post_event_15min"))
        self.assertEqual(self.label(1600, [event])[0], "negative")

    def test_end_of_recording_and_no_decisions_after_observation(self):
        short = {**CASE, "caseend": 2000}
        self.assertEqual(self.label(900, case=short)[:2], ("censored", "recording_ends_within_horizon"))
        t = track([0, 1900], [95, 95])
        self.assertEqual(decision_times(short, {"spo2": t}).tolist(), [900, 1200, 1500, 1800])

    def test_excluded_event_blocks_horizon(self):
        self.assertEqual(self.label(900, [self.event(1100, 1170, False)])[:3],
                         ("censored", "excluded_event_in_horizon", None))

    def test_onset_on_horizon_boundary_is_positive(self):
        self.assertEqual(self.label(900, [self.event(4500, 4560)])[:3], ("positive", None, 1))


class PatientSplits(unittest.TestCase):
    def test_test_lock_and_grouped_patient_disjointness(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "lock.json"
            ids = list(range(50))
            lock = lock_test(path, "artificial", ids)
            self.assertEqual(lock, lock_test(path, "artificial", ids[::-1]))
            with self.assertRaises(ValueError):
                lock_test(path, "artificial", ids + [50])
            rows = pd.DataFrame({"id": ids * 2, "status": ["positive"] * 50 + ["negative"] * 50})
            manifest = partition_manifest(lock, rows, "id")
            self.assertEqual(len(manifest["grouped_cv_validation_patients"]), 5)
            self.assertFalse(set(manifest["test_patients"]) & set(manifest["development_patients"]))
            seen = set()
            for fold in manifest["grouped_cv_validation_patients"].values():
                self.assertFalse(seen & set(fold))
                seen.update(fold)
            self.assertEqual(seen, set(manifest["development_patients"]))


class RamicBins(unittest.TestCase):
    def test_no_recording_gap_bridge(self):
        data = artificial_ramic([0, 10, 40, 50, 60], [7, 0, 2, 0, 0])
        labels = prediction_bins(data, baseline_inputs(data))
        self.assertEqual(labels.loc[2, "reason"], "no_eligible_contiguous_prior")
        self.assertEqual(labels.loc[1, "reason"], "no_contiguous_end_bracket")
        self.assertNotEqual(labels.loc[1, "segment_id"], labels.loc[2, "segment_id"])
        self.assertEqual(labels.loc[3, "status"], "negative")

    def test_upcoming_annotation_never_enters_baseline(self):
        a = artificial_ramic([0, 10, 20], [1, 2, 0])
        b = artificial_ramic([0, 10, 20], [1, 20, 0])
        features_a, features_b = baseline_inputs(a), baseline_inputs(b)
        self.assertEqual(features_a.loc[0, "previous_10min_dt_count"], 1)
        pd.testing.assert_series_equal(features_a.loc[0], features_b.loc[0])
        self.assertEqual(prediction_bins(b, features_b).loc[1, "target"], 1)

    def test_zero_requires_observation_proxy(self):
        data = artificial_ramic([0, 10, 20], [1, 0, 2])
        data.loc[1, "adequate_breath_proxy"] = False
        labels = prediction_bins(data, baseline_inputs(data))
        self.assertEqual(labels.loc[1, "reason"], "insufficient_target_breath_proxy")
        self.assertTrue(pd.isna(labels.loc[1, "target"]))


if __name__ == "__main__":
    unittest.main()
