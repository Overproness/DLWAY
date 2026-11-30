// The error-analysis numbers against scikit-learn (module plan M13, Phase 1, "Reference"): the same 3-class predictions, scored by lib/ml/errors and by scikit-learn, have to agree on the
// per-class precision, recall and F1, the macro and weighted F1, accuracy, kappa, MCC, the confusion matrix and its top mix-ups, the log loss, the Brier scores, and the reliability
// curve and its expected calibration error. Needs Python with scikit-learn and numpy (DLWAY_PYTHON); skipped without it.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { classCalibration, topLabelCalibration } from "../../../lib/ml/errors/calibration";
import { confusionPairs } from "../../../lib/ml/errors/confusion";
import { classificationOverview } from "../../../lib/ml/errors/overview";
import type { RowPredictions } from "../../../lib/ml/errors/types";
import { mulberry32 } from "../../../lib/repro/seed";

const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;
const ready = (() => {
  if (!python) return false;
  try {
    execFileSync(python, ["-c", "import sklearn, numpy"], { stdio: "ignore", timeout: 120000 });
    return true;
  } catch {
    return false;
  }
})();

const CLASSES = ["cat", "dog", "bird"];

/** 700 rows of a 3-class model that is right about 70% of the time and a little over-confident, from a fixed seed. */
function predictions(): RowPredictions {
  const random = mulberry32(2026);
  const actual: number[] = [];
  const predicted: number[] = [];
  const scores: number[][] = [];
  for (let i = 0; i < 700; i++) {
    const truth = Math.floor(random() * 3);
    // logits: the truth is favoured, with noise; a sharpening factor makes it over-confident
    const logits = [0, 1, 2].map((c) => (c === truth ? 1.1 : 0) + (random() - 0.5) * 3.2);
    const sharp = logits.map((l) => l * 1.6);
    const top = Math.max(...sharp);
    const exp = sharp.map((l) => Math.exp(l - top));
    const total = exp.reduce((a, b) => a + b, 0);
    const p = exp.map((e) => e / total);
    actual.push(truth);
    predicted.push(p.indexOf(Math.max(...p)));
    scores.push(p);
  }
  return { task: "classification", classes: CLASSES, keyKind: "position", keys: actual.map((_, i) => i), actual, predicted, scores, rowsEvaluated: actual.length };
}

const REFERENCE = `
import json, sys
import numpy as np
from sklearn.metrics import (accuracy_score, brier_score_loss, cohen_kappa_score, confusion_matrix, f1_score, log_loss, matthews_corrcoef, precision_recall_fscore_support)
from sklearn.calibration import calibration_curve

data = json.load(open(sys.argv[1]))
y = np.array(data["actual"])
pred = np.array(data["predicted"])
p = np.array(data["scores"])
labels = [0, 1, 2]
precision, recall, f1, support = precision_recall_fscore_support(y, pred, labels=labels, zero_division=0)
cm = confusion_matrix(y, pred, labels=labels)
out = {
    "accuracy": float(accuracy_score(y, pred)),
    "precision": precision.tolist(), "recall": recall.tolist(), "f1": f1.tolist(), "support": support.tolist(),
    "macroF1": float(f1_score(y, pred, average="macro", labels=labels)),
    "weightedF1": float(f1_score(y, pred, average="weighted", labels=labels)),
    "kappa": float(cohen_kappa_score(y, pred)),
    "mcc": float(matthews_corrcoef(y, pred)),
    "confusion": cm.tolist(),
    "logLoss": float(log_loss(y, p, labels=labels)),
    "brierMulti": float(np.mean(np.sum((p - np.eye(3)[y]) ** 2, axis=1))),
}
# the reliability curve of the class the model called: confidence against how often it was right
conf = p[np.arange(len(y)), pred]
right = (pred == y).astype(int)
frac, mean_p = calibration_curve(right, conf, n_bins=10, strategy="uniform")
counts = np.histogram(conf, bins=np.linspace(0, 1, 11))[0]
counts = counts[counts > 0]
out["topLabel"] = {"observed": frac.tolist(), "predicted": mean_p.tolist(), "rows": counts.tolist(), "ece": float(np.sum(counts / counts.sum() * np.abs(frac - mean_p)))}
# one class against the rest
perclass = []
for c in labels:
    f, m = calibration_curve((y == c).astype(int), p[:, c], n_bins=10, strategy="uniform")
    n = np.histogram(p[:, c], bins=np.linspace(0, 1, 11))[0]
    n = n[n > 0]
    perclass.append({"observed": f.tolist(), "predicted": m.tolist(), "rows": n.tolist(), "ece": float(np.sum(n / n.sum() * np.abs(f - m))), "brier": float(brier_score_loss((y == c).astype(int), p[:, c]))})
out["perClass"] = perclass
print(json.dumps(out))
`;

let dir = "";
// What the Python script prints: nested numbers by name.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let reference: Record<string, any>;
const rows = predictions();
beforeAll(() => {
  if (!ready) return;
  dir = mkdtempSync(join(tmpdir(), "dlway-errors-ref-"));
  writeFileSync(join(dir, "predictions.json"), JSON.stringify({ actual: rows.actual, predicted: rows.predicted, scores: rows.scores }));
  writeFileSync(join(dir, "reference.py"), REFERENCE);
  reference = JSON.parse(execFileSync(python!, ["-X", "utf8", join(dir, "reference.py"), join(dir, "predictions.json")], { encoding: "utf8", timeout: 120000 }).trim().split("\n").pop()!);
}, 120000);
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!ready)("the analysis against scikit-learn on the same predictions", () => {
  it("agrees on accuracy, kappa, MCC, the macro and weighted F1, and every class's precision, recall and F1", () => {
    const o = classificationOverview(rows);
    expect(o.accuracy).toBeCloseTo(reference.accuracy, 12);
    expect(o.kappa).toBeCloseTo(reference.kappa, 10);
    expect(o.mcc).toBeCloseTo(reference.mcc, 10);
    expect(o.macroF1).toBeCloseTo(reference.macroF1, 10);
    expect(o.weightedF1).toBeCloseTo(reference.weightedF1, 10);
    for (const row of o.classes) {
      expect(row.support).toBe(reference.support[row.index]);
      expect(row.precision).toBeCloseTo(reference.precision[row.index], 12);
      expect(row.recall).toBeCloseTo(reference.recall[row.index], 12);
      expect(row.f1).toBeCloseTo(reference.f1[row.index], 12);
    }
  });

  it("has the same confusion matrix, and its top mix-ups are scikit-learn's largest off-diagonal cells", () => {
    const o = classificationOverview(rows);
    expect(o.confusion).toEqual(reference.confusion);
    const expected = (reference.confusion as number[][]).flatMap((row, a) => row.map((count, b) => ({ a, b, count }))).filter((c) => c.a !== c.b && c.count > 0).sort((x, y) => y.count - x.count);
    const pairs = confusionPairs(o.confusion, CLASSES);
    expect(pairs.map((p) => p.count)).toEqual(expected.map((e) => e.count));
    expect([pairs[0].actualIndex, pairs[0].predictedIndex]).toEqual([expected[0].a, expected[0].b]);
  });

  it("agrees on the log loss and the Brier score (multi-class: the squared distance from the one-hot answer; one class: scikit-learn's binary form)", () => {
    const top = topLabelCalibration(rows)!;
    expect(top.logLoss).toBeCloseTo(reference.logLoss, 10);
    expect(top.brier).toBeCloseTo(reference.brierMulti, 12);
    rows.classes.forEach((_, c) => expect(classCalibration(rows, c)!.brier).toBeCloseTo(reference.perClass[c].brier, 12));
  });

  it("draws the reliability curve scikit-learn draws, bin by bin, and the same expected calibration error", () => {
    const top = topLabelCalibration(rows)!;
    expect(top.bins.map((b) => b.rows)).toEqual(reference.topLabel.rows);
    top.bins.forEach((b, i) => {
      expect(b.observed).toBeCloseTo(reference.topLabel.observed[i], 12);
      expect(b.predicted).toBeCloseTo(reference.topLabel.predicted[i], 12);
    });
    expect(top.ece).toBeCloseTo(reference.topLabel.ece, 12);
    rows.classes.forEach((_, c) => {
      const curve = classCalibration(rows, c)!;
      expect(curve.bins.map((b) => b.rows)).toEqual(reference.perClass[c].rows);
      curve.bins.forEach((b, i) => {
        expect(b.observed).toBeCloseTo(reference.perClass[c].observed[i], 12);
        expect(b.predicted).toBeCloseTo(reference.perClass[c].predicted[i], 12);
      });
      expect(curve.ece).toBeCloseTo(reference.perClass[c].ece, 12);
    });
  });

  it("is an over-confident model, which the curve says (the fixture is built to be one, so the reference is not agreeing about nothing)", () => {
    const top = topLabelCalibration(rows)!;
    expect(top.ece).toBeGreaterThan(0.03);
    expect(top.reading).toMatch(/Over-confident/);
  });
});
