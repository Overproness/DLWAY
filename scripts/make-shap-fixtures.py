"""Reference SHAP values from the Python `shap` library, for DLWAY's own explainers to be held to.

Run once (and again only when the reference should change):

    python -m venv env && env/Scripts/pip install shap scikit-learn pandas numpy
    env/Scripts/python scripts/make-shap-fixtures.py

It fits small scikit-learn models on a fixed table, asks `shap` for the values, and writes models + rows + values to
__tests__/fixtures/shap/pythonShapReference.json. __tests__/lib/explain/pythonShapReference.test.ts rebuilds each model in DLWAY's own saved format and requires
DLWAY's Tree SHAP and exact linear explainers to give the same numbers. Nothing here runs in the app or in the normal test run.
"""
import json
import os
import sys

import numpy as np
import pandas as pd
import shap
import sklearn
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.tree import DecisionTreeClassifier

OUT = os.path.join(os.path.dirname(__file__), "..", "__tests__", "fixtures", "shap", "pythonShapReference.json")

rng = np.random.RandomState(7)
N = 160
FEATURES = ["tenure", "charges", "calls", "age"]
X = pd.DataFrame(
    {
        "tenure": rng.randint(1, 72, N).astype(float),
        "charges": np.round(rng.uniform(20, 120, N), 2),
        "calls": rng.randint(0, 9, N).astype(float),
        "age": rng.randint(18, 80, N).astype(float),
    }
)
logit_score = -1.2 + 0.03 * (40 - X.tenure) + 0.012 * (X.charges - 70) + 0.25 * (X.calls - 3)
y_class = np.where(rng.uniform(size=N) < 1 / (1 + np.exp(-logit_score)), "Yes", "No")
y_number = 0.5 * X.charges + 0.3 * X.tenure + rng.normal(0, 2, N)

train = slice(0, 120)
explain_rows = X.iloc[120:128]
background = X.iloc[0:30]


def counts_node(t, i, classes):
    left, right = int(t.children_left[i]), int(t.children_right[i])
    n = int(t.n_node_samples[i])
    value = np.asarray(t.value[i][0], dtype=float)
    counts = value / value.sum() * n if abs(value.sum() - 1.0) < 1e-6 else value
    node = {"leaf": left == -1, "samples": n, "classCounts": {c: float(counts[k]) for k, c in enumerate(classes)}}
    if left == -1:
        node["prediction"] = classes[int(np.argmax(counts))]
        return node
    node["type"] = "numeric"
    node["featureIdx"] = int(t.feature[i])
    node["threshold"] = float(t.threshold[i])
    node["children"] = {"le": counts_node(t, left, classes), "gt": counts_node(t, right, classes)}
    return node


def regression_node(t, i):
    left = int(t.children_left[i])
    n = int(t.n_node_samples[i])
    value = float(t.value[i][0][0])
    node = {"leaf": left == -1, "samples": n, "value": value}
    if left == -1:
        node["prediction"] = value
        return node
    node["type"] = "numeric"
    node["featureIdx"] = int(t.feature[i])
    node["threshold"] = float(t.threshold[i])
    node["children"] = {"le": regression_node(t, left), "gt": regression_node(t, int(t.children_right[i]))}
    return node


def rows_of(frame):
    return [[float(v) for v in r] for r in frame.values]


fixtures = {
    "versions": {"shap": shap.__version__, "scikit-learn": sklearn.__version__, "numpy": np.__version__, "python": sys.version.split()[0]},
    "features": FEATURES,
    "background": rows_of(background),
    "rows": rows_of(explain_rows),
    "models": {},
}

# Linear regression: weight x (value - average value), interventional against the background.
lin = LinearRegression().fit(X.iloc[train], y_number.iloc[train])
e = shap.LinearExplainer(lin, background, feature_perturbation="interventional")
sv = e.shap_values(explain_rows)
fixtures["models"]["linear_regression"] = {
    "intercept": float(lin.intercept_),
    "coefficients": [float(c) for c in lin.coef_],
    "shap": [[float(v) for v in r] for r in sv],
    "base": float(np.ravel(e.expected_value)[0]),
    "predictions": [float(p) for p in lin.predict(explain_rows)],
}

# Logistic regression (two classes), in log-odds of the second class.
log = LogisticRegression(max_iter=1000).fit(X.iloc[train], y_class[train])
e = shap.LinearExplainer(log, background, feature_perturbation="interventional")
sv = e.shap_values(explain_rows)
fixtures["models"]["logistic_regression"] = {
    "classes": [str(c) for c in log.classes_],
    "intercept": float(log.intercept_[0]),
    "weights": [float(c) for c in log.coef_[0]],
    "shap": [[float(v) for v in r] for r in sv],
    "base": float(np.ravel(e.expected_value)[0]),
    "logOdds": [float(p) for p in log.decision_function(explain_rows)],
}

# Decision tree (probability of the second class), path-dependent Tree SHAP.
tree = DecisionTreeClassifier(max_depth=4, random_state=3).fit(X.iloc[train], y_class[train])
e = shap.TreeExplainer(tree, feature_perturbation="tree_path_dependent")
sv = e.shap_values(explain_rows)
classes = [str(c) for c in tree.classes_]
idx = len(classes) - 1
sv = np.asarray(sv)
values = sv[:, :, idx] if sv.ndim == 3 else sv
base = np.ravel(e.expected_value)[idx]
fixtures["models"]["decision_tree"] = {
    "classes": classes,
    "tree": counts_node(tree.tree_, 0, classes),
    "shap": [[float(v) for v in r] for r in values],
    "base": float(base),
    "probabilities": [float(p) for p in tree.predict_proba(explain_rows)[:, idx]],
}

# Random forest classifier, no bootstrap so every tree sees every row and the node counts are plain counts.
forest = RandomForestClassifier(n_estimators=6, max_depth=3, bootstrap=False, max_features=None, random_state=5).fit(X.iloc[train], y_class[train])
e = shap.TreeExplainer(forest, feature_perturbation="tree_path_dependent")
sv = np.asarray(e.shap_values(explain_rows))
classes = [str(c) for c in forest.classes_]
idx = len(classes) - 1
values = sv[:, :, idx] if sv.ndim == 3 else sv
fixtures["models"]["random_forest_classifier"] = {
    "classes": classes,
    "forest": [counts_node(est.tree_, 0, classes) for est in forest.estimators_],
    "shap": [[float(v) for v in r] for r in values],
    "base": float(np.ravel(e.expected_value)[idx]),
    "probabilities": [float(p) for p in forest.predict_proba(explain_rows)[:, idx]],
}

# Random forest regressor.
regressor = RandomForestRegressor(n_estimators=6, max_depth=3, bootstrap=False, max_features=None, random_state=5).fit(X.iloc[train], y_number.iloc[train])
e = shap.TreeExplainer(regressor, feature_perturbation="tree_path_dependent")
sv = np.asarray(e.shap_values(explain_rows))
fixtures["models"]["random_forest_regressor"] = {
    "forest": [regression_node(est.tree_, 0) for est in regressor.estimators_],
    "shap": [[float(v) for v in r] for r in sv],
    "base": float(np.ravel(e.expected_value)[0]),
    "predictions": [float(p) for p in regressor.predict(explain_rows)],
}

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, "w", encoding="utf-8") as f:
    json.dump(fixtures, f, indent=1)
print("wrote", os.path.relpath(OUT), "with shap", shap.__version__)
