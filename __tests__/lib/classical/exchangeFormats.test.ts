// A saved classical model written as PMML and as ONNX and read back: the model that comes back scores the same rows the same way. The ONNX files are also run by a small interpreter written from the
// operator definitions (ai.onnx.ml LinearRegressor, LinearClassifier, TreeEnsembleRegressor, TreeEnsembleClassifier) that shares no code with the writer, so a file that only reads back correctly through
// our own reader would fail here.
import { XMLValidator } from "fast-xml-parser";
import { describe, expect, it } from "vitest";
import { buildClassicalModelFile } from "../../../lib/ml/classical/file";
import { scoreClassicalRecords, encodeRecord } from "../../../lib/ml/classical/score";
import { fromPmml, pmmlRefusal, toPmml } from "../../../lib/ml/classical/pmml";
import { fromOnnx, onnxRefusal, toOnnx } from "../../../lib/ml/classical/onnx";
import { parseOnnxMetadata } from "../../../lib/dataHub/parse/onnx";
import type { ClassicalModelFile } from "../../../lib/ml/classical/types";
import { churnRows, node, planRows, priceRows, runClassicalScript, type Row } from "../../helpers/classicalHarness";
import { readOp, runOnnx } from "../../helpers/onnxInterpreter";

function trained(type: string, config: Record<string, string | number>, rows: Row[], target: string): ClassicalModelFile {
  const run = runClassicalScript([node(type, config)], rows, target);
  const built = buildClassicalModelFile(run.payload, { name: type, targetColumn: target, trainRows: rows.filter((r) => r.split === "train").length });
  if (!built.ok) throw new Error(built.message);
  return JSON.parse(JSON.stringify(built.file)) as ClassicalModelFile;
}

const same = (a: ClassicalModelFile, b: ClassicalModelFile, rows: Row[], what: string, probabilityTolerance = 1e-9): void => {
  const x = scoreClassicalRecords(a, rows);
  const y = scoreClassicalRecords(b, rows);
  expect(y.task, what).toBe(x.task);
  if (x.task === "regression" && y.task === "regression") x.values.forEach((v, i) => expect(Math.abs(v - y.values[i]), `${what} row ${i}`).toBeLessThan(probabilityTolerance * Math.max(1, Math.abs(v))));
  if (x.task === "classification" && y.task === "classification") {
    // The classes may come in another order in the file that was read; compare by name.
    x.probabilities.forEach((row, i) => x.classes.forEach((c, k) => expect(Math.abs(row[k] - y.probabilities[i][y.classes.indexOf(c)]), `${what} row ${i} class ${c}`).toBeLessThan(probabilityTolerance)));
  }
};

const churn = churnRows(300);
const numericChurn = churn.map(({ tenure, charges, calls, Churn, split }) => ({ tenure, charges, calls, Churn, split })) as Row[];
const plans = planRows(150);
const prices = priceRows(150).map(({ size, age, price, split }) => ({ size, age, price, split })) as Row[];

describe("PMML", () => {
  const cases: { name: string; type: string; config: Record<string, string | number>; rows: Row[]; target: string; algorithm: string }[] = [
    { name: "linear regression", type: "linear_regression", config: {}, rows: prices, target: "price", algorithm: "linear_regression" },
    { name: "logistic regression", type: "logistic_regression", config: { learningRate: 0.05, iterations: 200 }, rows: numericChurn, target: "Churn", algorithm: "logistic_regression" },
    { name: "decision tree with text columns and blanks", type: "decision_tree", config: { algorithm: "c45", maxDepth: 5 }, rows: churn, target: "Churn", algorithm: "decision_tree_c45" },
    { name: "decision tree, ID3, three classes", type: "decision_tree", config: { algorithm: "id3", maxDepth: 4 }, rows: plans, target: "plan", algorithm: "decision_tree_id3" },
    { name: "random forest classifier", type: "random_forest", config: { numTrees: 8, maxDepth: 4 }, rows: churn, target: "Churn", algorithm: "random_forest_classifier" },
    { name: "random forest regressor", type: "random_forest", config: { taskType: "regression", numTrees: 8, maxDepth: 4 }, rows: prices, target: "price", algorithm: "random_forest_regressor" },
    { name: "AdaBoost", type: "adaboost", config: { numEstimators: 12 }, rows: churn, target: "Churn", algorithm: "adaboost" },
    { name: "gradient boosting, two classes", type: "gradient_boosting", config: { numTrees: 12, maxDepth: 3, learningRate: 0.2 }, rows: churn, target: "Churn", algorithm: "gradient_boosting" },
    { name: "gradient boosting, three classes", type: "gradient_boosting", config: { numTrees: 8, maxDepth: 3, learningRate: 0.3 }, rows: plans, target: "plan", algorithm: "gradient_boosting" },
    { name: "gradient boosting, regression", type: "gradient_boosting", config: { taskType: "regression", numTrees: 15, maxDepth: 3, learningRate: 0.2 }, rows: prices, target: "price", algorithm: "gradient_boosting" },
    { name: "naive Bayes, Gaussian", type: "naive_bayes", config: { variant: "gaussian" }, rows: numericChurn, target: "Churn", algorithm: "naive_bayes_gaussian" },
  ];
  for (const c of cases) {
    it(`${c.name}: a well-formed PMML 4.4 document that reads back to a model giving the same answers`, async () => {
      const file = trained(c.type, c.config, c.rows, c.target);
      expect(file.algorithm).toBe(c.algorithm);
      const xml = toPmml(file);
      expect(XMLValidator.validate(xml)).toBe(true);
      expect(xml).toContain('<PMML xmlns="http://www.dmg.org/PMML-4_4" version="4.4">');
      expect(xml).toContain("<DataDictionary");
      const back = await fromPmml(xml, { name: "read back" });
      expect(back.task).toBe(file.task);
      expect(back.encoding.headers).toEqual(file.encoding.headers);
      same(file, back, c.rows, c.name);
    });
  }

  it("keeps the text categories a tree splits on in the data dictionary, and a missing value goes the way the scorer sends it", async () => {
    const file = trained("decision_tree", { algorithm: "c45", maxDepth: 5 }, churn, "Churn");
    const xml = toPmml(file);
    // Every field the tree compares with a category is listed with its values.
    const splitFields = [...xml.matchAll(/<SimplePredicate field="(\w+)" operator="equal"/g)].map((m) => m[1]);
    for (const field of new Set(splitFields)) expect(xml).toMatch(new RegExp(`<DataField name="${field}" optype="categorical" dataType="string"><Value value=`));
    expect(xml).toMatch(/<DataField name="contract" optype="categorical" dataType="string"/);
    expect(xml).toMatch(/defaultChild="\d+"/);
    // The first rows of the table have blank contracts and regions: they score the same through the file.
    const blanks = churn.filter((r) => r.contract === "");
    expect(blanks.length).toBeGreaterThan(0);
    same(file, await fromPmml(xml), blanks, "blanks");
  });

  it("refuses the models it cannot say, with the reason", async () => {
    const knn = trained("knn", { k: 3 }, numericChurn, "Churn");
    expect(pmmlRefusal(knn)).toMatch(/knn model cannot be written as PMML/);
    expect(() => toPmml(knn)).toThrow(/cannot be written as PMML/);
    await expect(fromPmml("<html/>")).rejects.toThrow(/not a PMML document/);
    await expect(fromPmml('<PMML version="4.4"><DataDictionary/></PMML>')).rejects.toThrow(/does not know/);
  });
});

describe("ONNX", () => {
  const rowsOf = (file: ClassicalModelFile, rows: Row[]): number[][] => rows.map((r) => encodeRecord(file.encoding, r).map((v) => (v === null ? Number.NaN : Number(v))));
  const numericPlans = plans.map(({ minutes, data, texts, plan, split }) => ({ minutes, data, texts, plan, split })) as Row[];
  const cases: { name: string; type: string; config: Record<string, string | number>; rows: Row[]; target: string; op: string }[] = [
    { name: "linear regression", type: "linear_regression", config: {}, rows: prices, target: "price", op: "LinearRegressor" },
    { name: "binary logistic regression", type: "logistic_regression", config: { learningRate: 0.05, iterations: 200 }, rows: numericChurn, target: "Churn", op: "LinearClassifier" },
    { name: "decision tree", type: "decision_tree", config: { algorithm: "c45", maxDepth: 5 }, rows: numericChurn, target: "Churn", op: "TreeEnsembleClassifier" },
    { name: "random forest classifier", type: "random_forest", config: { numTrees: 8, maxDepth: 4 }, rows: numericChurn, target: "Churn", op: "TreeEnsembleClassifier" },
    { name: "random forest regressor", type: "random_forest", config: { taskType: "regression", numTrees: 8, maxDepth: 4 }, rows: prices, target: "price", op: "TreeEnsembleRegressor" },
    { name: "gradient boosting, two classes", type: "gradient_boosting", config: { numTrees: 12, maxDepth: 3, learningRate: 0.2 }, rows: numericChurn, target: "Churn", op: "TreeEnsembleClassifier" },
    { name: "gradient boosting, three classes", type: "gradient_boosting", config: { numTrees: 8, maxDepth: 3, learningRate: 0.3 }, rows: numericPlans, target: "plan", op: "TreeEnsembleClassifier" },
    { name: "gradient boosting, regression", type: "gradient_boosting", config: { taskType: "regression", numTrees: 15, maxDepth: 3, learningRate: 0.2 }, rows: prices, target: "price", op: "TreeEnsembleRegressor" },
  ];
  for (const c of cases) {
    it(`${c.name}: a valid file the operators' definitions run to the model's own answers, and that reads back`, () => {
      const file = trained(c.type, c.config, c.rows, c.target);
      const bytes = toOnnx(file);
      // The file is valid protocol buffers with the structure the existing ONNX reader expects.
      const meta = Object.fromEntries((parseOnnxMetadata(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer).rows as [string, string | number][]).map(([k, v]) => [k, v]));
      expect(meta.producer).toContain("DLWAY");
      expect(meta.node_count).toBe(1);
      expect(String(meta.opset_imports)).toContain("ai.onnx.ml=3");
      expect(String(meta.inputs)).toBe("X");
      const op = readOp(bytes);
      expect(op.type).toBe(c.op);
      expect(op.domain).toBe("ai.onnx.ml");
      // The interpreter (float32 arithmetic in the file, so a small tolerance).
      const out = runOnnx(bytes, rowsOf(file, c.rows));
      const own = scoreClassicalRecords(file, c.rows);
      if (own.task === "regression") out.values!.forEach((v, i) => expect(Math.abs(v - own.values[i]), `row ${i}`).toBeLessThan(1e-3 * Math.max(1, Math.abs(own.values[i]))));
      else {
        out.probabilities!.forEach((p, i) => own.classes.forEach((cl, k) => expect(Math.abs(p[(op.attrs.classlabels_strings as string[]).indexOf(cl)] - own.probabilities[i][k]), `row ${i} ${cl}`).toBeLessThan(2e-3)));
        // A forest's label is its probabilities' largest (the file has no vote to cast), so compare labels where the model is sure.
        if (c.type !== "random_forest") {
          let agree = 0;
          out.label!.forEach((l, i) => (agree += l === own.classes[own.predicted[i]] ? 1 : 0));
          expect(agree / c.rows.length).toBeGreaterThan(0.97);
        }
      }
      // Read back, it is a model of ours that scores the same rows the same way.
      const back = fromOnnx(bytes, { featureNames: file.encoding.headers });
      same(file, back, c.rows, c.name, 2e-3);
    });
  }

  it("AdaBoost is written as a weighted vote of one-split trees", () => {
    const file = trained("adaboost", { numEstimators: 10 }, numericChurn, "Churn");
    const bytes = toOnnx(file);
    const out = runOnnx(bytes, rowsOf(file, numericChurn));
    const own = scoreClassicalRecords(file, numericChurn);
    if (own.task !== "classification") throw new Error("not a classifier");
    // The rows with no missing value agree with the model on the class.
    let agree = 0;
    out.label!.forEach((l, i) => (agree += l === own.classes[own.predicted[i]] ? 1 : 0));
    expect(agree / numericChurn.length).toBeGreaterThan(0.99);
  });

  it("refuses a model that reads text columns, a logistic regression with several classes and the algorithms that are not trees or lines", () => {
    const withText = trained("random_forest", { numTrees: 3 }, churn, "Churn");
    expect(onnxRefusal(withText)).toMatch(/reads text columns \((contract|region)/);
    expect(() => toOnnx(withText)).toThrow(/works on numbers only/);
    expect(onnxRefusal(trained("knn", { k: 3 }, numericChurn, "Churn"))).toMatch(/knn model cannot be written as ONNX/);
    expect(() => fromOnnx(new Uint8Array([8, 8]))).toThrow(/no graph/);
  });
});
