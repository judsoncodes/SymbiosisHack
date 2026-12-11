"""Threshold and patient-cluster evaluation for comparable 10-minute decisions."""

import numpy as np
from scipy.special import expit, logit


EPS = 1e-6
METRICS = ("auroc", "auprc", "sensitivity", "specificity", "precision", "brier",
           "calibration_slope", "calibration_intercept", "false_alerts_per_patient_day")


def log_odds(p):
    return logit(np.clip(p, EPS, 1 - EPS))


def threshold_at_budget(y, p, daily_budget):
    ranking = np.argsort(-p, kind="stable")
    s, n = p[ranking], y[ranking]
    ends = np.r_[s[1:] != s[:-1], True]
    tps, fps = np.cumsum(n)[ends], np.cumsum(1 - n)[ends]
    thresholds = s[ends]
    allowed = np.flatnonzero(fps <= daily_budget * len(y) / 144)
    if not len(allowed):
        return float(np.nextafter(float(s[0]), np.inf))
    chosen = min(allowed, key=lambda i: (-tps[i], fps[i], -thresholds[i]))
    return float(thresholds[chosen])


def calibration_fit(p, positive, negative):
    """Joint unpenalized intercept and slope against log odds."""
    x = log_odds(p)
    weight = positive + negative
    if positive.sum() == 0 or negative.sum() == 0:
        return None, None
    a, b = float(logit(positive.sum() / weight.sum())), 0.0
    for _ in range(30):
        prob = expit(a + b * x)
        residual = positive - weight * prob
        v = weight * prob * (1 - prob)
        v0, v1, v2 = v.sum(), np.dot(v, x), np.dot(v, x * x)
        det = v0 * v2 - v1 * v1
        if det <= 1e-10 or not np.isfinite(det):
            return None, None
        g0, g1 = residual.sum(), np.dot(residual, x)
        da, db = (v2 * g0 - v1 * g1) / det, (v0 * g1 - v1 * g0) / det
        # Limit large iterates on sparse or nearly separated bootstrap samples.
        scale = max(1, abs(da) / 5, abs(db) / 5)
        a, b = a + da / scale, b + db / scale
        if max(abs(da), abs(db)) < 1e-7:
            return float(b), float(a)
    return None, None


def measures(scores, positives, negatives, threshold):
    """scores sorted from high to low, with outcome counts combined at each tie."""
    p, n = positives.sum(), negatives.sum()
    tp, fp = positives.cumsum(), negatives.cumsum()
    pp = np.divide(tp, tp + fp, out=np.zeros_like(tp, dtype=float), where=(tp + fp) > 0)
    alert = scores >= threshold
    true_alert, false_alert = positives[alert].sum(), negatives[alert].sum()
    slope, intercept = calibration_fit(scores, positives, negatives)
    return {
        "auroc": float(np.dot(negatives, tp - positives / 2) / (p * n)) if p and n else None,
        "auprc": float(np.dot(positives, pp) / p) if p and n else None,
        "sensitivity": float(true_alert / p) if p else None,
        "specificity": float(1 - false_alert / n) if n else None,
        "precision": float(true_alert / (true_alert + false_alert)) if true_alert + false_alert else None,
        "brier": float((np.dot(positives, (1 - scores) ** 2) + np.dot(negatives, scores ** 2)) / (p + n)),
        "calibration_slope": slope,
        "calibration_intercept": intercept,
        "false_alerts_per_patient_day": float(false_alert * 144 / (p + n)),
        "true_alerts": int(true_alert),
        "false_alerts": int(false_alert),
    }


def counts_by_score(y, p, patient_index):
    ascending, group = np.unique(p, return_inverse=True)
    scores = ascending[::-1]
    group = len(scores) - 1 - group
    shape = (int(patient_index.max()) + 1, len(scores))
    points = patient_index * shape[1] + group
    positive = np.bincount(points, weights=y, minlength=np.prod(shape)).reshape(shape)
    negative = np.bincount(points, weights=1-y, minlength=np.prod(shape)).reshape(shape)
    return scores, positive, negative


def point_metrics(y, p, threshold):
    scores, positive, negative = counts_by_score(y, p, np.zeros(len(y), dtype=int))
    return measures(scores, positive[0], negative[0], threshold)


def interval(values, repeats):
    finite = np.asarray([v for v in values if v is not None and np.isfinite(v)])
    adequate = len(finite) >= repeats * .90
    return {"ci95": [float(x) for x in np.quantile(finite, [.025, .975])] if adequate else None,
            "valid_replicates": len(finite)}


def evaluate_predictions(frame, thresholds, *, seed, repeats):
    grouped = np.unique(frame.patient_id.to_numpy(), return_inverse=True)[1]
    n_patients = int(grouped.max()) + 1
    rng = np.random.default_rng(seed)
    resamples = rng.multinomial(n_patients, np.ones(n_patients) / n_patients, size=repeats)
    y = frame.target.to_numpy(dtype=int)
    points, replicated = {}, {}
    for name, threshold in thresholds.items():
        score, pos, neg = counts_by_score(y, frame[name].to_numpy(), grouped)
        points[name] = measures(score, pos.sum(axis=0), neg.sum(axis=0), threshold)
        draws = []
        for start in range(0, repeats, 50):
            weights = resamples[start:start+50]
            draws.extend(measures(score, p, n, threshold) for p,n in zip(weights @ pos, weights @ neg))
        replicated[name] = draws
    result = {"patients": n_patients, "bins": len(frame), "positive_bins": int(y.sum()),
              "scored_patient_days": len(frame) / 144, "bootstrap_seed": seed,
              "bootstrap_replicates": repeats, "models": {}, "paired_differences": {}}
    for name in thresholds:
        result["models"][name] = {"point": points[name], "intervals": {
            k: interval([r[k] for r in replicated[name]], repeats) for k in METRICS}}
    for rival in ("recent_dt", "logistic"):
        differences = {}
        for metric in ("auprc", "auroc", "brier", "sensitivity", "false_alerts_per_patient_day"):
            ds = [a[metric] - b[metric] if a[metric] is not None and b[metric] is not None else None
                  for a,b in zip(replicated["lightgbm"], replicated[rival])]
            left, right = points["lightgbm"][metric], points[rival][metric]
            differences[metric] = {"point": left - right if left is not None and right is not None else None,
                                   **interval(ds, repeats)}
        result["paired_differences"][f"lightgbm_minus_{rival}"] = differences
    return result
