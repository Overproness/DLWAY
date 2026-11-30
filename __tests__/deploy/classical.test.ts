// A classical model as a web page: for every family the Builder trains, the page's answers are the Studio's own scorer's on random inputs, the bundle's sample inputs reproduce, and the page loads
// no library. The signature comes from the model file.

import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildClassicalBundle } from "../../lib/deploy/bundle/classical";
import { asMemoryFiles } from "../../lib/deploy/bundle/files";
import type { RuntimeFiles } from "../../lib/deploy/bundle/runtimeFiles";
import { runChecks } from "../../lib/deploy/checks/run";
import { categoriesOf, resolveClassicalSignature } from "../../lib/deploy/classical/signature";
import { memorySource } from "../../lib/deploy/runtime/files";
import { loadModel } from "../../lib/deploy/runtime/model";
import { buildTarget } from "../../lib/deploy/targets";
import { scoreClassicalRecords } from "../../lib/ml/classical/score";
import type { ClassicalModelFile } from "../../lib/ml/classical/types";
import { MODELS } from "./classicalModels";
import { mulberry32 } from "../../lib/repro/seed";

const runtime: RuntimeFiles = { version: "test", files: [{ path: "runtime/dlway-runtime.js", bytes: new TextEncoder().encode("var DLWAY={};"), contentType: "text/javascript" }] };

const signatureOf = (file: ClassicalModelFile) => resolveClassicalSignature(file, undefined, undefined);

describe("what a classical model takes and gives", () => {
  it("reads a text column's categories from the model, and lets a blank be where the model reads one", () => {
    const file = MODELS.at(-1)!;
    expect(categoriesOf(file, 1)).toEqual(["blue", "red"]);
    const { signature, ready } = signatureOf(file);
    expect(ready).toBe(true);
    expect(signature.input).toMatchObject({ kind: "tabular", fields: [{ name: "a", type: "number", required: false }, { name: "colour", type: "category", options: ["blue", "red"] }] });
    expect(signature.outputs[0]).toMatchObject({ kind: "classes", labels: ["no", "yes"] });
  });

  it("warns that a nearest-neighbours page carries its training rows", () => {
    expect(signatureOf(MODELS.find((m) => m.algorithm === "knn")!).findings.map((f) => f.id)).toContain("knn-holds-data");
  });
});

describe("the page answers as the Studio does", () => {
  it.each(MODELS.map((file) => [file.algorithm, file] as const))("%s: the same label, scores and numbers on random rows", async (_, file) => {
    const { signature } = signatureOf(file);
    const bundle = await buildClassicalBundle({ file, signature, runtime });
    const loaded = await loadModel({ source: memorySource(asMemoryFiles(bundle.files)) });
    const random = mulberry32(7);
    for (let i = 0; i < 40; i++) {
      const row: Record<string, number | string> = { a: Math.round((random() * 4 - 2) * 1000) / 1000, ...(file.encoding.headers[1] === "colour" ? { colour: random() < 0.5 ? "red" : "blue" } : { b: Math.round((random() * 4 - 2) * 1000) / 1000 }) };
      const studio = scoreClassicalRecords(file, [row]);
      const answer = (await loaded.predict(row))[signature.outputs[0].name];
      if (studio.task === "regression") expect(answer).toMatchObject({ kind: "number", value: studio.values[0] });
      else {
        expect(answer.kind).toBe("classes");
        if (answer.kind === "classes") {
          expect(answer.label).toBe(studio.classes[studio.predicted[0]]);
          expect(answer.confidence).toBeCloseTo(studio.probabilities[0][studio.predicted[0]], 12);
        }
      }
    }
    const tests = await loaded.runTests();
    expect(tests.failures).toEqual([]);
    expect(tests.total).toBeGreaterThan(0);
    const report = await runChecks({ bundle, findings: signatureOf(file).findings });
    expect(report.ok).toBe(true);
  });

  it("makes a page that loads no library, and Python apps that need numpy only", async () => {
    const file = MODELS[3];
    const bundle = await buildClassicalBundle({ file, signature: signatureOf(file).signature, runtime });
    expect(bundle.manifest.runtime.backend).toBe("classical");
    const page = new TextDecoder().decode(bundle.files.find((f) => f.path === "index.html")!.bytes);
    expect(page).not.toMatch(/tfjs|onnxruntime|cdn\.jsdelivr/);
    expect(page).toContain("runtime/dlway-runtime.js");
    for (const id of ["webApp", "singleFile", "widget", "module", "modelFiles"] as const) expect(buildTarget(id, bundle).bytes).toBeGreaterThan(0);
    const gradio = buildTarget("gradio", bundle, {}, { version: "x", files: [] } as never);
    const text = (path: string) => new TextDecoder().decode(gradio.files.find((f) => f.path === path)!.bytes);
    expect(text("requirements.txt")).not.toMatch(/tensorflow|onnxruntime/);
    expect(text("requirements.txt")).toMatch(/numpy/);
    expect(text("README.md")).toContain("scored in Python itself");
  });

  it("ships the scorer inside the built runtime", async () => {
    const latest = JSON.parse(await readFile(join(process.cwd(), "public", "deploy-runtime", "latest.json"), "utf8")) as { version: string };
    const built = await readFile(join(process.cwd(), "public", "deploy-runtime", latest.version, "dlway-runtime.js"), "utf8");
    expect(built).toContain("dlway-classical-model");
  });
});
