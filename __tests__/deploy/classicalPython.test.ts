// A classical model in Python (M11): for every family, the Python app's copy of the scorer gives the Studio's answers on random rows, and the bundle's own sample inputs
// reproduce. Needs a Python with numpy (DLWAY_PYTHON, or RESEARCH_PYTHON).

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildClassicalBundle } from "../../lib/deploy/bundle/classical";
import { loadPythonRuntime, type RuntimeFiles } from "../../lib/deploy/bundle/runtimeFiles";
import { resolveClassicalSignature } from "../../lib/deploy/classical/signature";
import { buildTarget } from "../../lib/deploy/targets";
import { scoreClassicalRecords } from "../../lib/ml/classical/score";
import { mulberry32 } from "../../lib/repro/seed";
import { MODELS } from "./classicalModels";
import { FEATURES, prepared } from "./prepHelpers";
import { runProgram } from "../../lib/deploy/runtime/program";
import { encodeRecord, scoreEncodedRows } from "../../lib/ml/classical/score";
import type { ClassicalModelFile } from "../../lib/ml/classical/types";
import "@/lib/ml/preprocessing/transforms";

const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;
const ready = (() => {
  if (!python) return false;
  try {
    execFileSync(python, ["-c", "import numpy"], { stdio: "ignore", timeout: 60000 });
    return true;
  } catch {
    return false;
  }
})();

const runtime: RuntimeFiles = { version: "test", files: [{ path: "runtime/dlway-runtime.js", bytes: new TextEncoder().encode("var DLWAY={};"), contentType: "text/javascript" }] };
const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const PROBE = `import json, sys
sys.path.insert(0, ".")
import dlway_runtime as runtime
model = runtime.load(".")
rows = json.load(open("rows.json", encoding="utf-8"))
out = []
for row in rows:
    answer = next(iter(model.predict(row).values()))
    out.append({k: answer.get(k) for k in ("kind", "label", "confidence", "value")})
print(json.dumps({"backend": model.backend, "tests": model.run_tests(), "answers": out}))
`;

describe.skipIf(!ready)("a classical model in Python", () => {
  it.each(MODELS.map((file) => [file.algorithm, file] as const))("%s: the same label, scores and numbers as the Studio", async (_, file) => {
    const { signature } = resolveClassicalSignature(file, undefined, undefined);
    const bundle = await buildClassicalBundle({ file, signature, runtime });
    const pythonRuntime = await loadPythonRuntime((path) => readFile(join(process.cwd(), "public", "deploy-runtime", path)));
    const target = buildTarget("api", bundle, {}, pythonRuntime);
    const dir = mkdtempSync(join(tmpdir(), "dlway-classical-"));
    dirs.push(dir);
    for (const entry of target.files) {
      mkdirSync(dirname(join(dir, entry.path)), { recursive: true });
      writeFileSync(join(dir, entry.path), entry.bytes);
    }
    const random = mulberry32(11);
    const rows = Array.from({ length: 60 }, () => ({
      a: Math.round((random() * 4 - 2) * 1000) / 1000,
      ...(file.encoding.headers[1] === "colour" ? { colour: ["red", "blue", "green"][Math.floor(random() * 3)] } : { b: Math.round((random() * 4 - 2) * 1000) / 1000 }),
    }));
    writeFileSync(join(dir, "rows.json"), JSON.stringify(rows));
    writeFileSync(join(dir, "probe.py"), PROBE);
    const said = JSON.parse(execFileSync(python!, ["probe.py"], { cwd: dir, encoding: "utf8", timeout: 120000 })) as { backend: string; tests: { total: number; failures: unknown[] }; answers: { kind: string; label?: string; confidence?: number; value?: number }[] };

    expect(said.backend).toBe("classical");
    expect(said.tests.failures).toEqual([]);
    expect(said.tests.total).toBeGreaterThan(0);
    rows.forEach((row, i) => {
      const studio = scoreClassicalRecords(file, [row]);
      const answer = said.answers[i];
      if (studio.task === "regression") expect(answer.value).toBeCloseTo(studio.values[0], 10);
      else {
        expect(answer.label).toBe(studio.classes[studio.predicted[0]]);
        expect(answer.confidence).toBeCloseTo(studio.probabilities[0][studio.predicted[0]], 10);
      }
    });
  }, 120000);

  it("behind its fitted preparation: the raw columns in, the Studio's answer for the prepared row out", async () => {
    const { lowered } = await prepared();
    const file: ClassicalModelFile = {
      format: "dlway-classical-model", formatVersion: 1, algorithm: "logistic_regression", task: "classification", name: "churn", seed: 1, targetColumn: "spent", classes: ["low", "high"],
      encoding: { mode: "numeric", headers: FEATURES }, trainRows: 12,
      model: { classes: ["low", "high"], intercept: -0.2, weights: [0.8, 1.1, -0.4, 0.3, -0.6, 0.5, 0.9, 0.05, -0.02], threshold: 0.5 },
    };
    const { signature } = resolveClassicalSignature(file, undefined, undefined, { lowered });
    const bundle = await buildClassicalBundle({ file, signature, runtime });
    const pythonRuntime = await loadPythonRuntime((path) => readFile(join(process.cwd(), "public", "deploy-runtime", path)));
    const target = buildTarget("api", bundle, {}, pythonRuntime);
    const dir = mkdtempSync(join(tmpdir(), "dlway-classical-prep-"));
    dirs.push(dir);
    for (const entry of target.files) {
      mkdirSync(dirname(join(dir, entry.path)), { recursive: true });
      writeFileSync(join(dir, entry.path), entry.bytes);
    }
    const random = mulberry32(5);
    const plans = ["basic", "free", "pro", "team"];
    const rows = Array.from({ length: 40 }, () => ({ age: 20 + Math.round(random() * 50), income: 30000 + Math.round(random() * 90000), plan: plans[Math.floor(random() * 4)], member: random() < 0.5, joined: `20${18 + Math.floor(random() * 5)}-0${1 + Math.floor(random() * 9)}-1${Math.floor(random() * 9)}` }));
    writeFileSync(join(dir, "rows.json"), JSON.stringify(rows));
    writeFileSync(join(dir, "probe.py"), PROBE);
    const said = JSON.parse(execFileSync(python!, ["probe.py"], { cwd: dir, encoding: "utf8", timeout: 120000 })) as { tests: { failures: unknown[] }; answers: { label?: string; confidence?: number }[] };
    expect(said.tests.failures).toEqual([]);
    rows.forEach((row, i) => {
      const numbers = runProgram(lowered.program, row);
      const studio = scoreEncodedRows(file, [encodeRecord(file.encoding, Object.fromEntries(FEATURES.map((name, j) => [name, numbers[j]])))]);
      if (studio.task === "regression") throw new Error("a classifier");
      expect(said.answers[i].label).toBe(studio.classes[studio.predicted[0]]);
      expect(said.answers[i].confidence).toBeCloseTo(studio.probabilities[0][studio.predicted[0]], 10);
    });
  }, 120000);
});
