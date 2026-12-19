"""Model B only. Freeze on development patients, then evaluate the locked holdout once."""

import argparse
from itertools import product
from pathlib import Path
import json
import platform
import time

import joblib
import lightgbm
import numpy as np
import pandas as pd
import sklearn
from lightgbm import LGBMClassifier
from sklearn.impute import SimpleImputer
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits

from .features_history import HIST_FEATURES, add_history_features
from .milestone3_censoring import eligible_rows, load_partition, patient_counts, split_manifest
from .milestone3_metrics import evaluate_predictions, log_odds, point_metrics, threshold_at_budget
from .pipeline_io import atomic_write, sha256_file, write_json, write_table


CONFIG = {
    "seed": 731, "bootstrap_seed": 20261211, "bootstrap_repeats": 1000,
    "budget_false_alerts_per_scored_day": 8, "logistic_C": 1.0, "lightgbm_workers": 4,
    "lightgbm_grid": {
        "num_leaves": [7, 15, 31], "min_child_samples": [80, 300],
        "n_estimators": [200, 500], "reg_lambda": [1.0, 10.0],
        "colsample_bytree": [0.7, 1.0], "subsample": [0.8], "subsample_freq": [1],
    },
    "learning_rate": 0.04, "calibration_methods_in_tie_order": ["raw", "sigmoid", "isotonic"],
    "selection": {"hyperparameters": "maximum uncalibrated patient-grouped OOF average precision",
                  "calibration": "minimum leave-one-development-fold-out Brier score",
                  "threshold": "maximum OOF sensitivity at the prespecified false-alert budget"},
    "target": "Published DT > 0 in the upcoming eligible 600-second bin",
    "baseline": "Prior eligible completed interval's annotated DT count / annotated breaths",
    "feature_order": HIST_FEATURES,
    "feature_definitions": {
        "previous_10min_dt_count": "Published DT count in the previous completed bin",
        "previous_10min_dt_fraction": "Previous DT count divided by that bin's annotated breaths",
        "previous_10min_breath_count": "Published annotated breaths in the previous completed bin",
        "previous_10min_breath_coverage_proxy": "Prior respiratory breaths divided by prior RR times ten, capped at one",
    },
}


def fit_learner(name, x, y, config, params=None):
    if name == "recent_dt":
        return None
    if name == "logistic":
        estimator = make_pipeline(SimpleImputer(strategy="median"), StandardScaler(), LogisticRegression(
            C=config["logistic_C"], random_state=config["seed"], solver="lbfgs", max_iter=1000))
    else:
        estimator = LGBMClassifier(**params, learning_rate=config["learning_rate"],
                                   random_state=config["seed"], n_jobs=config["lightgbm_workers"],
                                   verbosity=-1, deterministic=True, force_col_wise=True)
    return estimator.fit(x, y)


def raw_score(name, estimator, x):
    if name == "recent_dt":
        return x["previous_10min_dt_fraction"].to_numpy(dtype=float)
    return estimator.predict_proba(x)[:, 1]


def fit_calibrator(method, p, y):
    if method == "sigmoid":
        return LogisticRegression(C=1e6, solver="lbfgs", max_iter=1000).fit(log_odds(p)[:, None], y)
    if method == "isotonic":
        return IsotonicRegression(out_of_bounds="clip", y_min=0, y_max=1).fit(p, y)
    return None


def calibrated(method, calibration, p):
    if method == "sigmoid":
        return calibration.predict_proba(log_odds(p)[:, None])[:, 1]
    if method == "isotonic":
        return calibration.predict(p)
    return p


def tune_calibration(raw, y, validation, config):
    results = {}
    for method in config["calibration_methods_in_tie_order"]:
        prediction = np.empty(len(y))
        for mask in validation:
            fitted = fit_calibrator(method, raw[~mask], y[~mask])
            prediction[mask] = calibrated(method, fitted, raw[mask])
        results[method] = (float(brier_score_loss(y, prediction)), prediction)
    method = min(results, key=lambda method: results[method][0])
    return method, results[method][1], {m: score for m, (score, _) in results.items()}


def same(a, b, tol=1e-9):
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k], tol) for k in a)
    if isinstance(a, (list, tuple)):
        return len(a) == len(b) and all(same(x, y, tol) for x, y in zip(a, b))
    if isinstance(a, float):
        return abs(a - b) <= tol * max(1, abs(a))
    return a == b


def predict_new(history, model_dir, model="lightgbm"):
    """Score new per-patient bin history with a frozen model directory."""
    model_dir = Path(model_dir)
    frozen = json.loads((model_dir / "frozen.json").read_text(encoding="utf-8"))
    est = joblib.load(model_dir / "frozen_predictors.joblib")[model]
    feats = add_history_features(history)
    x = feats[frozen["config"]["feature_order"]].astype(float)
    p = calibrated(est["method"], est["calibrator"], raw_score(model, est["predictor"], x))
    return feats[["patient_id", "decision_time_utc"]].assign(risk=p, alert=p >= est["threshold"])


def read_eligible(source, ids):
    return add_history_features(
        eligible_rows(load_partition(source, "decisions", ids), load_partition(source, "features", ids)))


def development(eligible, folds, config):
    x = eligible[config["feature_order"]].astype(float)
    y = eligible.target.to_numpy(dtype=int)
    validation = [eligible.patient_id.isin(folds[k]).to_numpy() for k in sorted(folds)]
    if not (np.sum(validation, axis=0) == 1).all():
        raise ValueError("Development bins must each have exactly one OOF assignment")
    if any(len(np.unique(y[mask])) != 2 for mask in validation):
        raise ValueError("Each saved development fold must contain both classes")

    def oof(name, params=None):
        if name == "recent_dt":
            return raw_score(name, None, x)
        out = np.empty(len(y))
        for mask in validation:
            fitted = fit_learner(name, x.loc[~mask], y[~mask], config, params)
            out[mask] = raw_score(name, fitted, x.loc[mask])
        return out

    candidates, best = [], None
    grid = config["lightgbm_grid"]
    # Fixed enumeration makes earliest tied hyperparameters reproducible.
    keys = sorted(grid)
    for values in product(*(grid[k] for k in keys)):
        params = dict(zip(keys, values))
        p = oof("lightgbm", params)
        ap = float(average_precision_score(y, p))
        candidates.append({"parameters": params, "oof_auprc": ap})
        if best is None or ap > best[0]:
            best = ap, params, p
        print(f"Development LightGBM {params} AP={ap:.5f}", flush=True)

    estimates, studies = {}, {}
    for name, raw, params in (("recent_dt", oof("recent_dt"), None), ("logistic", oof("logistic"), None),
                              ("lightgbm", best[2], best[1])):
        method, p, scores = tune_calibration(raw, y, validation, config)
        threshold = threshold_at_budget(y, p, config["budget_false_alerts_per_scored_day"])
        studies[name] = {"calibration_method": method, "calibration_brier_by_method": scores,
                         "raw_oof_auprc": float(average_precision_score(y, raw)),
                         "threshold": threshold, "lightgbm_parameters": params,
                         "calibrated_oof": point_metrics(y, p, threshold)}
        estimates[name] = {"predictor": fit_learner(name, x, y, config, params),
                           "calibrator": fit_calibrator(method, raw, y), "method": method, "threshold": threshold}
    return {"candidates": candidates, "models": studies}, estimates


def score_frame(eligible, estimates, config):
    eligible = add_history_features(eligible)
    x = eligible[config["feature_order"]].astype(float)
    scored = eligible[[*["patient_id", "decision_time_utc"], "target"]].copy()
    for name, estimator in estimates.items():
        p = raw_score(name, estimator["predictor"], x)
        scored[name] = calibrated(estimator["method"], estimator["calibrator"], p)
    return scored


def eval_cached(output, frozen, scored):
    config = frozen["config"]
    thresholds = {name: row["threshold"] for name, row in frozen["development"]["models"].items()}
    return evaluate_predictions(scored, thresholds, seed=config["bootstrap_seed"],
                                repeats=config["bootstrap_repeats"])


def check_freeze(output, frozen, inv):
    if frozen["input_digests"] != inv:
        raise ValueError("Inputs changed since freeze")
    if sha256_file(output / "frozen_predictors.joblib") != frozen["artifact_sha256"]:
        raise ValueError("Frozen predictor artifact hash mismatch")
    cached = output / "test_predictions.parquet"
    if cached.exists():
        provenance = json.loads((output / "test_predictions_manifest.json").read_text(encoding="utf-8"))
        if (provenance["predictions_sha256"] != sha256_file(cached)
                or provenance["freeze_sha256"] != sha256_file(output / "frozen.json")):
            raise ValueError("Cached predictions do not match the frozen run")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--reproduce", action="store_true", help="Reproduce saved development and metrics from cached predictions without reopening source test rows")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    source, output = args.source, args.output
    dev, test, folds = split_manifest(source)
    investigation = json.loads((output / "censoring_development.json").read_text(encoding="utf-8"))
    inv = {name: sha256_file(source / name) for name in investigation["inputs"]}
    if investigation["inputs"] != inv:
        raise ValueError("The censoring investigation and training data must use identical input digests")
    freeze_path = output / "frozen.json"
    metrics_path = output / "locked_test_metrics.json"
    scored_path = output / "test_predictions.parquet"
    with threadpool_limits(limits=1):
        if freeze_path.exists():
            frozen = json.loads(freeze_path.read_text(encoding="utf-8"))
            check_freeze(output, frozen, inv)
            if args.reproduce:
                if not metrics_path.exists() or not scored_path.exists():
                    raise ValueError("Reproduction requires a completed frozen run and cached scores")
                result, _ = development(read_eligible(source, dev), folds, frozen["config"])
                if not same(result, frozen["development"]):
                    raise ValueError("Reproduced development decisions differ from the frozen record")
                reproduced = eval_cached(output, frozen, pd.read_parquet(scored_path))
                if reproduced != json.loads(metrics_path.read_text(encoding="utf-8")):
                    raise ValueError("Reproduced metrics differ from the locked report")
                print("Reproduced development and test metrics from saved scores, without opening test source rows.")
                return
            if metrics_path.exists():
                print(f"Locked test already evaluated. Using saved results at {metrics_path}.")
                return
        else:
            if args.reproduce:
                raise ValueError("No saved run to reproduce")
            report = Path("docs/milestone3_results.md")
            narrative = report.read_text(encoding="utf-8")
            if "## 2. RAMIC-I censoring investigation" not in narrative or "29,470" not in narrative:
                raise ValueError("Record the completed censoring investigation in the report before training")
            atomic_write(output / "pretraining_report.md", lambda p: p.write_text(narrative, encoding="utf-8"))
            development_rows = read_eligible(source, dev)
            result, estimates = development(development_rows, folds, CONFIG)
            atomic_write(output / "frozen_predictors.joblib", lambda p: joblib.dump(estimates, p, compress=3))
            frozen = {
                "config": CONFIG, "development": result, "input_digests": inv,
                "development_patients_scored": development_rows.patient_id.nunique(),
                "development_bins": len(development_rows),
                "artifact_sha256": sha256_file(output / "frozen_predictors.joblib"),
                "investigation_sha256": sha256_file(output / "censoring_development.json"),
                "pretraining_report_sha256": sha256_file(output / "pretraining_report.md"),
                "frozen_at_unix": time.time(),
                "versions": {"python": platform.python_version(), "scikit_learn": sklearn.__version__,
                             "lightgbm": lightgbm.__version__, "numpy": np.__version__, "pandas": pd.__version__},
            }
            write_json(freeze_path, frozen)
            print("Development configuration, models, calibrators and thresholds frozen.", flush=True)

        if scored_path.exists():
            scored = pd.read_parquet(scored_path)
        else:
            # The marker intentionally fails closed if interrupted between source access and caching.
            with (output / "test_access.json").open("x", encoding="utf-8") as file:
                json.dump({"freeze_sha256": sha256_file(freeze_path), "requested_at_unix": time.time()}, file)
            held_labels = load_partition(source, "decisions", test)
            test_eligible = eligible_rows(held_labels, load_partition(source, "features", test))
            estimates = joblib.load(output / "frozen_predictors.joblib")
            scored = score_frame(test_eligible, estimates, frozen["config"])
            atomic_write(output / "test_counts_by_patient.csv", lambda p: patient_counts(held_labels).to_csv(p, index=False))
            write_table(scored_path, scored)
            write_json(output / "test_predictions_manifest.json", {
                "predictions_sha256": sha256_file(scored_path), "freeze_sha256": sha256_file(freeze_path)})
            print(f"Scored locked test source once: {len(scored):,} eligible bins.", flush=True)
        result = eval_cached(output, frozen, scored)
        write_json(metrics_path, result)
        print({name: value["point"]["auprc"] for name, value in result["models"].items()}, flush=True)


if __name__ == "__main__":
    main()
