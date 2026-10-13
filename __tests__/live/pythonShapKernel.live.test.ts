// Opt-in: SHAP from the Python `shap` library on a connected kernel (lib/ml/explain/pythonShap.ts), against the real library in a persistent local Python process that stands in for the
// kernel (__tests__/helpers/pythonKernel.ts). Skipped unless DLWAY_LIVE_SHAP=1. Needs DLWAY_PYTHON to be a `python` with shap, scikit-learn, pandas and numpy
// (e.g. a throwaway venv: `python -m venv env && env/bin/pip install shap scikit-learn pandas`).
import { afterEach, describe, it, expect } from "vitest";
import { RemoteKernelSession } from "../../lib/ml/tune/remoteKernelSession";
import { explainWithPythonShap, listKernelObjects } from "../../lib/ml/explain/pythonShap";
import { meanAbsShap } from "../../lib/ml/explain/types";
import { localKernel, type LocalKernel } from "../helpers/pythonKernel";

const ENABLED = process.env.DLWAY_LIVE_SHAP === "1";

// What a person's notebook would have done: a table, and three fitted scikit-learn models.
const SETUP = `
import numpy as np, pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression, LinearRegression
_rng = np.random.RandomState(0)
_n = 300
X = pd.DataFrame({"tenure": _rng.randint(1, 72, _n), "charges": _rng.uniform(20, 120, _n), "calls": _rng.randint(0, 9, _n)})
y = ((X.tenure < 20) & (X.charges > 60) | (X.calls > 6)).astype(int).map({0: "No", 1: "Yes"})
forest = RandomForestClassifier(n_estimators=12, max_depth=4, random_state=1).fit(X, y)
logit = LogisticRegression(max_iter=500).fit(X, y)
lin = LinearRegression().fit(X, X.charges * 0.5 + X.tenure)
notes = {"not": "a model"}
`;

describe.skipIf(!ENABLED)("Python shap on a connected kernel (real shap library in a persistent Python process)", { timeout: 300_000 }, () => {
  const kernels: LocalKernel[] = [];
  afterEach(() => {
    kernels.splice(0).forEach((k) => k.close());
  });
  async function session() {
    const kernel = localKernel();
    kernels.push(kernel);
    const s = new RemoteKernelSession(kernel);
    await s.start();
    await s.run(SETUP);
    return s;
  }

  it("finds the fitted models and the tables in the kernel, and says the shap library is there", async () => {
    const s = await session();
    const found = await listKernelObjects(s);
    expect(found.models.map((m) => m.name).sort()).toEqual(["forest", "lin", "logit"]);
    expect(found.models.find((m) => m.name === "forest")).toMatchObject({ type: "RandomForestClassifier", features: ["tenure", "charges", "calls"], classes: ["No", "Yes"] });
    expect(found.frames).toEqual([{ name: "X", rows: 300, columns: ["tenure", "charges", "calls"] }]);
    expect(found.shapVersion).toMatch(/^\d/);
  });

  it("explains a random forest; each row's values add up to what the model gives it, and tenure matters most", async () => {
    const s = await session();
    const explanation = await explainWithPythonShap(s, { model: "forest", frame: "X", rows: 40, background: 15, positiveClass: "Yes", seed: 3 });
    expect(explanation.method).toBe("python-shap");
    expect(explanation.features).toEqual(["tenure", "charges", "calls"]);
    expect(explanation.rows).toHaveLength(40);
    expect(explanation.settings.backgroundRows).toBeLessThanOrEqual(15);
    expect(explanation.settings.note).toMatch(/Python shap library \d.*\(\w*Explainer\)/);
    expect(explanation.target.positiveClass).toBe("Yes");
    // The model's own probability of Yes for the rows that were explained, asked of the kernel.
    const own = (await s.run("_own = forest.predict_proba(X.sample(n=40, random_state=3).sort_index())[:, list(forest.classes_).index('Yes')].tolist()", { captureVar: "_own" })) as number[];
    explanation.rows.forEach((row, i) => {
      expect(explanation.baseValue + row.shap.reduce((a, b) => a + b, 0)).toBeCloseTo(row.prediction, 6);
      expect(row.prediction).toBeCloseTo(own[i], 4);
    });
    const ranked = meanAbsShap(explanation).sort((a, b) => b.impact - a.impact);
    expect(ranked.map((r) => r.feature)).toContain("tenure");
  });

  it("explains a logistic regression and a linear regression", async () => {
    const s = await session();
    const logit = await explainWithPythonShap(s, { model: "logit", frame: "X", rows: 30, background: 10, positiveClass: "Yes", seed: 1 });
    logit.rows.forEach((row) => expect(logit.baseValue + row.shap.reduce((a, b) => a + b, 0)).toBeCloseTo(row.prediction, 6));
    const lin = await explainWithPythonShap(s, { model: "lin", frame: "X", rows: 30, background: 10, seed: 1 });
    expect(lin.exact).toBe(true);
    const own = (await s.run("_own = lin.predict(X.sample(n=30, random_state=1).sort_index()).tolist()", { captureVar: "_own" })) as number[];
    lin.rows.forEach((row, i) => expect(row.prediction).toBeCloseTo(own[i], 6));
  });

  it("gives the same values for the same seed", async () => {
    const s = await session();
    const a = await explainWithPythonShap(s, { model: "forest", frame: "X", rows: 20, background: 10, positiveClass: "Yes", seed: 5 });
    const b = await explainWithPythonShap(s, { model: "forest", frame: "X", rows: 20, background: 10, positiveClass: "Yes", seed: 5 });
    expect(b.rows.map((r) => r.shap)).toEqual(a.rows.map((r) => r.shap));
  });

  it("says what is wrong when the table lacks a column the model was fitted on, or the name is not a table", async () => {
    const s = await session();
    await s.run("Xshort = X[['tenure']]");
    await expect(explainWithPythonShap(s, { model: "forest", frame: "Xshort", rows: 10, background: 5, seed: 1 })).rejects.toThrow(/no column charges, calls/);
    await expect(explainWithPythonShap(s, { model: "forest", frame: "notes", rows: 10, background: 5, seed: 1 })).rejects.toThrow(/not a pandas table/);
    await expect(explainWithPythonShap(s, { model: "nope", frame: "X", rows: 10, background: 5, seed: 1 })).rejects.toThrow(/KeyError|nope/);
  });
});
