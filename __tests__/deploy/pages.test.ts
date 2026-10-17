// The files a page loads: pinned to the versions this app tests with, never to whatever is latest. (The page for a Hugging Face model is tested in hubBundle.test.ts.)

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ORT_BASE_URL, ORT_ENGINE_FILES, ORT_INTEGRITY, ORT_URL, ORT_VERSION, TFJS_INTEGRITY, TFJS_URL, TFJS_VERSION, TRANSFORMERS_URL, TRANSFORMERS_VERSION } from "@/lib/deploy/pins";
import { indexHtml } from "@/lib/deploy/targets/webApp";
import { defaultAppSpec } from "@/lib/deploy/app/defaults";

const installed = (pkg: string) => JSON.parse(readFileSync(join(process.cwd(), "node_modules", pkg, "package.json"), "utf8")) as { version: string };

describe("the files a page loads", () => {
  it("pins TF.js to the installed version, with the integrity hash of that exact file", () => {
    expect(TFJS_VERSION).toBe(installed("@tensorflow/tfjs").version);
    const file = readFileSync(join(process.cwd(), "node_modules", "@tensorflow", "tfjs", "dist", "tf.min.js"));
    expect(TFJS_INTEGRITY).toBe(`sha384-${createHash("sha384").update(file).digest("base64")}`);
    const html = indexHtml(defaultAppSpec({ version: 1, input: { kind: "tensor", shape: [1], dtype: "float32" }, outputs: [] }, "m"));
    expect(html).toContain(`<script src="${TFJS_URL}" integrity="${TFJS_INTEGRITY}" crossorigin="anonymous"></script>`);
  });

  it("pins transformers.js to the installed version, never to whatever is latest", () => {
    expect(TRANSFORMERS_VERSION).toBe(installed("@huggingface/transformers").version);
    expect(TRANSFORMERS_URL).toContain(`@huggingface/transformers@${TRANSFORMERS_VERSION}`);
    expect(TRANSFORMERS_URL).not.toMatch(/@huggingface\/transformers"/);
  });

  it("pins ONNX Runtime Web to the installed version, with the integrity hash of the script and the engine files beside it", () => {
    expect(ORT_VERSION).toBe(installed("onnxruntime-web").version);
    expect(ORT_URL).toBe(`${ORT_BASE_URL}ort.wasm.min.js`);
    expect(ORT_URL).toContain(`onnxruntime-web@${ORT_VERSION}/dist/`);
    const dist = join(process.cwd(), "node_modules", "onnxruntime-web", "dist");
    expect(ORT_INTEGRITY).toBe(`sha384-${createHash("sha384").update(readFileSync(join(dist, "ort.wasm.min.js"))).digest("base64")}`);
    // The engine the script fetches is in the same folder of the same package.
    for (const file of ORT_ENGINE_FILES) expect(readFileSync(join(dist, file)).length).toBeGreaterThan(1000);
  });

  it("is served to the preview from our own origin: the vendored TF.js is the pinned file", () => {
    // `npm install` copies it there (scripts/postinstall-tfjs.mjs), refusing a file that is not the pinned one.
    const vendored = join(process.cwd(), "public", "deploy-runtime", "vendor", `tf-${TFJS_VERSION}.min.js`);
    let file: Buffer | null = null;
    try {
      file = readFileSync(vendored);
    } catch {
      // A checkout that has not run its postinstall yet has no copy; the preview then says so rather than the test failing for it.
    }
    if (file) expect(`sha384-${createHash("sha384").update(file).digest("base64")}`).toBe(TFJS_INTEGRITY);
  });

  it("and so is the vendored ONNX Runtime, with its engine", () => {
    const vendor = join(process.cwd(), "public", "deploy-runtime", "vendor");
    let script: Buffer | null = null;
    try {
      script = readFileSync(join(vendor, `ort-${ORT_VERSION}.wasm.min.js`));
    } catch {
      // Not copied yet (see the TF.js test above).
    }
    if (script) {
      expect(`sha384-${createHash("sha384").update(script).digest("base64")}`).toBe(ORT_INTEGRITY);
      expect(readFileSync(join(vendor, `ort-${ORT_VERSION}.engine.wasm`)).length).toBe(readFileSync(join(process.cwd(), "node_modules", "onnxruntime-web", "dist", "ort-wasm-simd-threaded.wasm")).length);
    }
  });
});
