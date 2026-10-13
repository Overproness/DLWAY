"""Reference values for lib/ml/scoreMetrics.ts, produced with scikit-learn. Run once and commit the output:

    python __tests__/fixtures/generateScoreMetrics.py > __tests__/fixtures/scoreMetrics.json

Nothing from Python runs in the app or in the test run; the JSON is a fixture. Cases are small and fixed (a seeded numpy generator) so the file is
stable, and they include the awkward ones: tied scores, a class that never appears, and probabilities of exactly 0 and 1.
"""
import json
import sys

import numpy as np
import sklearn
from sklearn.metrics import (
    average_precision_score,
    log_loss,
    precision_recall_curve,
    roc_auc_score,
    roc_curve,
)

rng = np.random.default_rng(20261011)


def round_list(values, digits=12):
    return [None if v is None else round(float(v), digits) for v in values]


def binary_case(name, scores, truth):
    # Everything is computed from the rounded numbers that are stored, so the test sees exactly what scikit-learn saw.
    scores = np.round(np.asarray(scores, dtype=float), 12)
    truth = np.asarray(truth, dtype=int)
    fpr, tpr, roc_thresholds = roc_curve(truth, scores, drop_intermediate=False)
    precision, recall, pr_thresholds = precision_recall_curve(truth, scores)
    return {
        "name": name,
        "scores": round_list(scores),
        "truth": truth.tolist(),
        "rocAuc": float(roc_auc_score(truth, scores)),
        "averagePrecision": float(average_precision_score(truth, scores)),
        "logLoss": float(log_loss(truth, np.clip(scores, 1e-15, 1 - 1e-15), labels=[0, 1])),
        "rocCurve": {"fpr": round_list(fpr), "tpr": round_list(tpr)},
        # sklearn lists precision and recall from the lowest threshold up and ends with the (recall 0, precision 1) point.
        "prCurve": {"precision": round_list(precision), "recall": round_list(recall)},
    }


def multiclass_case(name, probs, truth):
    probs = np.asarray(probs, dtype=float)
    probs = np.round(probs / probs.sum(axis=1, keepdims=True), 12)
    truth = np.asarray(truth, dtype=int)
    k = probs.shape[1]
    return {
        "name": name,
        "probs": [round_list(row) for row in probs],
        "truth": truth.tolist(),
        "classes": k,
        "rocAucMacro": float(roc_auc_score(truth, probs, multi_class="ovr", average="macro", labels=list(range(k)))),
        "rocAucWeighted": float(roc_auc_score(truth, probs, multi_class="ovr", average="weighted", labels=list(range(k)))),
        "logLoss": float(log_loss(truth, probs, labels=list(range(k)))),
        "averagePrecisionPerClass": [float(average_precision_score((truth == c).astype(int), probs[:, c])) for c in range(k)],
        "rocAucPerClass": [float(roc_auc_score((truth == c).astype(int), probs[:, c])) for c in range(k)],
    }


binary = []
# A plain ranking with no ties.
truth = rng.integers(0, 2, 40)
scores = np.clip(truth * 0.35 + rng.random(40) * 0.65, 0, 1)
binary.append(binary_case("random, no ties", scores, truth))
# Scores that repeat, so thresholds are shared by several rows.
truth = rng.integers(0, 2, 30)
scores = np.round(np.clip(truth * 0.3 + rng.random(30) * 0.7, 0, 1), 1)
binary.append(binary_case("many ties", scores, truth))
# A perfect and a worst-possible ranking.
binary.append(binary_case("perfect", [0.1, 0.2, 0.8, 0.9], [0, 0, 1, 1]))
binary.append(binary_case("reversed", [0.9, 0.8, 0.2, 0.1], [0, 0, 1, 1]))
# Hard 0 / 1 probabilities: the log loss must be clipped, not infinite.
binary.append(binary_case("hard probabilities", [0.0, 1.0, 1.0, 0.0, 1.0, 0.0], [0, 1, 0, 1, 1, 0]))
# Heavily imbalanced, as churn is.
truth = (rng.random(60) < 0.15).astype(int)
scores = np.clip(truth * 0.25 + rng.random(60) * 0.6, 0, 1)
binary.append(binary_case("imbalanced", scores, truth))

multiclass = []
for name, n, k in [("three classes", 45, 3), ("four classes, one rare", 60, 4)]:
    truth = rng.integers(0, k, n)
    if name.startswith("four"):
        truth = np.where(rng.random(n) < 0.08, 3, rng.integers(0, 3, n))
    probs = rng.random((n, k)) + 0.1
    probs[np.arange(n), truth] += 0.6
    multiclass.append(multiclass_case(name, probs, truth))

json.dump({"scikitLearn": sklearn.__version__, "binary": binary, "multiclass": multiclass}, sys.stdout, indent=1)
