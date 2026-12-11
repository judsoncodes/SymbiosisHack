"""Train Pulseview's binary gradient-boosted decision stumps in Python."""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
import subprocess


SCRIPT_DIRECTORY = Path(__file__).resolve().parent
DEMO_MODEL = SCRIPT_DIRECTORY.parent / "src" / "generated" / "ventilation-model.json"
LEARNING_RATE = 0.24
BOOSTING_ROUNDS = 36
MINIMUM_LEAF_SIZE = 10
L2_PENALTY = 1.0
TRANSITION_MS = 10_000


def sigmoid(log_odds):
    return 1 / (1 + math.exp(-log_odds))


def read_runs(manifest):
    """Share waveform preprocessing with the dashboard so feature values agree."""
    command = ["node", str(SCRIPT_DIRECTORY / "prepare-ventilation-data.mjs")]
    if manifest is not None:
        command.append(str(manifest.resolve()))
    result = subprocess.run(command, capture_output=True, encoding="utf-8", check=False)
    if result.returncode:
        raise ValueError(result.stderr.strip() or "Waveform preparation failed.")
    return json.loads(result.stdout)


def training_examples(runs):
    features, labels = [], []
    for run in runs:
        onset = run["onset"]
        for row in run["rows"]:
            if "features" not in row:
                continue
            if onset is not None and onset <= row["time"] < onset + TRANSITION_MS:
                continue
            features.append(row["features"])
            labels.append(int(onset is not None and row["time"] >= onset + TRANSITION_MS))
    return features, labels


def split_gain(gradient, hessian):
    return gradient**2 / (hessian + L2_PENALTY)


def fit_stump(sorted_columns, gradients, hessians):
    total_gradient, total_hessian = sum(gradients), sum(hessians)
    parent_gain = split_gain(total_gradient, total_hessian)
    best_gain, stump = 0.0, None

    for feature, column in enumerate(sorted_columns):
        left_gradient, left_hessian = 0.0, 0.0
        for position, (value, row_index) in enumerate(column[:-1]):
            left_gradient += gradients[row_index]
            left_hessian += hessians[row_index]
            left_count = position + 1
            next_value = column[position + 1][0]
            if min(left_count, len(column) - left_count) < MINIMUM_LEAF_SIZE or value == next_value:
                continue
            right_gradient = total_gradient - left_gradient
            right_hessian = total_hessian - left_hessian
            improvement = (
                split_gain(left_gradient, left_hessian)
                + split_gain(right_gradient, right_hessian)
                - parent_gain
            )
            if improvement > best_gain:
                best_gain = improvement
                stump = {
                    "feature": feature,
                    "cut": (value + next_value) / 2,
                    "left": LEARNING_RATE * left_gradient / (left_hessian + L2_PENALTY),
                    "right": LEARNING_RATE * right_gradient / (right_hessian + L2_PENALTY),
                }
    return stump


def stump_update(stump, features):
    branch = "left" if features[stump["feature"]] <= stump["cut"] else "right"
    return stump[branch]


def train_gradient_boosting(features, labels):
    """Fit additive trees using the gradient and curvature of logistic loss."""
    positives = sum(labels)
    if min(positives, len(labels) - positives) < MINIMUM_LEAF_SIZE:
        raise ValueError("Training needs at least ten usable feature rows in each class.")
    bias = math.log(positives / (len(labels) - positives))
    predictions = [bias] * len(labels)
    sorted_columns = [
        sorted((row[feature], index) for index, row in enumerate(features))
        for feature in range(len(features[0]))
    ]
    trees = []
    for _ in range(BOOSTING_ROUNDS):
        probabilities = [sigmoid(value) for value in predictions]
        gradients = [label - probability for label, probability in zip(labels, probabilities)]
        hessians = [probability * (1 - probability) for probability in probabilities]
        stump = fit_stump(sorted_columns, gradients, hessians)
        if stump is None:
            break
        trees.append(stump)
        predictions = [
            prediction + stump_update(stump, row)
            for prediction, row in zip(predictions, features)
        ]
    if not trees:
        raise ValueError("The training features did not produce a usable tree split.")
    return {"bias": bias, "trees": trees}


def model_score(model, features):
    prediction = model["bias"]
    for stump in model["trees"]:
        prediction += stump_update(stump, features)
    return 100 * sigmoid(prediction)


def rule_score(features):
    rate_rise, volume_fall, residual_rise = features
    rapid_shallow = min(max(rate_rise, 0) / 0.36, max(volume_fall, 0) / 0.26)
    return math.floor(min(100, 100 * max(rapid_shallow, residual_rise / 8)) + 0.5)


def first_alert(rows, score, threshold):
    consecutive = 0
    for row in rows:
        features = row.get("features")
        consecutive = consecutive + 1 if features is not None and score(features) >= threshold else 0
        if consecutive >= 2:
            return row["time"]
    return None


def evaluate(runs, score, threshold):
    delays = []
    changed_runs = false_alerts = early_alerts = 0
    for run in runs:
        onset = run["onset"]
        alert = first_alert(run["rows"], score, threshold)
        if onset is None:
            false_alerts += int(alert is not None)
            continue
        changed_runs += 1
        if alert is not None:
            if alert < onset:
                early_alerts += 1
            else:
                delays.append(math.floor((alert - onset) / 1000 + 0.5))
    delays.sort()
    return {
        "detected": len(delays),
        "changedRuns": changed_runs,
        "falseAlerts": false_alerts,
        "earlyAlerts": early_alerts,
        "steadyRuns": len(runs) - changed_runs,
        "medianDelaySeconds": delays[len(delays) // 2] if delays else None,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, help="JSON manifest of labeled bench waveform CSV files.")
    parser.add_argument("--output", type=Path, help="Destination for the exported model JSON.")
    args = parser.parse_args()
    output = (args.output or DEMO_MODEL).resolve()
    if args.manifest and output == DEMO_MODEL.resolve():
        parser.error("Bench training needs a separate --output so the simulated dashboard model is preserved.")

    try:
        data = read_runs(args.manifest)
        training_runs = [run for run in data["runs"] if run["split"] == "train"]
        holdout_runs = [run for run in data["runs"] if run["split"] == "holdout"]
        for name, runs in (("Training", training_runs), ("Holdout", holdout_runs)):
            if {run["onset"] is None for run in runs} != {False, True}:
                raise ValueError(f"{name} needs both regular and changed runs.")
        features, labels = training_examples(training_runs)
        model = train_gradient_boosting(features, labels)
        metrics = {
            "ml": evaluate(holdout_runs, lambda row: model_score(model, row), data["alertThreshold"]),
            "rule": evaluate(holdout_runs, rule_score, data["alertThreshold"]),
        }
        model.update({
            "trainingRuns": len(training_runs),
            "holdoutRuns": len(holdout_runs),
            "metrics": metrics,
            "trainingSource": "labeled_bench" if args.manifest else "synthetic",
            "trainer": "Python gradient boosting",
        })
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps(model, indent=2) + "\n", encoding="utf-8")
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps({"trees": len(model["trees"]), "trainingRows": len(features), "metrics": metrics}, indent=2))


if __name__ == "__main__":
    main()
