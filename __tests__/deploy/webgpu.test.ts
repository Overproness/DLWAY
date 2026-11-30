// The WebGPU option of a deployment (module plan M11 §4.4; decided 30 November 2026: an option per deployment, off unless the person turns it on). A bundle built with it names its
// library's WebGPU build in the manifest; a page that loads it moves the model onto that build only where the browser has WebGPU and the model gives its sample answers there, and
// otherwise runs it as a page without the option does, saying why. Here "the browser" is faked: navigator.gpu, and a document whose script tag "loads" by running what the
// test says. TF.js's WebGPU back end is stood in for by the CPU's kernels under the name "webgpu"; ONNX Runtime's WebGPU build by onnxruntime-node.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as tf from "@tensorflow/tfjs";
import * as ort from "onnxruntime-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildBundle } from "@/lib/deploy/bundle/build";
import { asMemoryFiles, decodeText } from "@/lib/deploy/bundle/files";
import type { BundleRuntime } from "@/lib/deploy/bundle/manifest";
import { DEFAULT_FORMAT, readFormat } from "@/lib/deploy/records";
import { ORT_BASE_URL, ORT_URL, ORT_VERSION, ORT_WEBGPU_ENGINE_FILES, ORT_WEBGPU_INTEGRITY, ORT_WEBGPU_URL, TFJS_URL, TFJS_VERSION, TFJS_WEBGPU_INTEGRITY, TFJS_WEBGPU_URL } from "@/lib/deploy/pins";
import { memorySource } from "@/lib/deploy/runtime/files";
import type { Ort, OrtSession, OrtTensor } from "@/lib/deploy/runtime/onnx";
import { libraryOf, ONNX_RUNTIME, ONNX_WEBGPU, TFJS_RUNTIME, TFJS_WEBGPU, withWebgpu } from "@/lib/deploy/targets/library";
import { runtimeFromDisk, trainedArtifact } from "./helpers";

vi.setConfig({ testTimeout: 120_000 });

const dist = join(process.cwd(), "node_modules", "onnxruntime-web", "dist");
const sha384 = (bytes: Buffer) => `sha384-${createHash("sha384").update(bytes).digest("base64")}`;

describe("the WebGPU builds a page may load", () => {
  it("are pinned: ONNX Runtime's to the installed file and the engine it fetches, TF.js's back end to TF.js's version", () => {
    expect(ORT_WEBGPU_URL).toBe(`${ORT_BASE_URL}ort.webgpu.min.js`);
    expect(ORT_WEBGPU_INTEGRITY).toBe(sha384(readFileSync(join(dist, "ort.webgpu.min.js"))));
    const script = readFileSync(join(dist, "ort.webgpu.min.js"), "utf8");
    for (const file of ORT_WEBGPU_ENGINE_FILES) expect(existsSync(join(dist, file))).toBe(true);
    expect(script).toContain(ORT_WEBGPU_ENGINE_FILES[0]);
    expect(readFileSync(join(dist, ORT_WEBGPU_ENGINE_FILES[0]), "utf8")).toContain(ORT_WEBGPU_ENGINE_FILES[1]);
    expect(ORT_WEBGPU_URL).toContain(ORT_VERSION);
    expect(TFJS_WEBGPU_URL).toBe(`https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-webgpu@${TFJS_VERSION}/dist/tf-backend-webgpu.min.js`);
    expect(TFJS_WEBGPU_INTEGRITY).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/);
  });

  it("are named in the runtime section only when asked for, and never for a classical model", () => {
    const tfjs: BundleRuntime = { version: "v", backend: "tfjs", tfjs: TFJS_RUNTIME };
    const onnx: BundleRuntime = { version: "v", backend: "onnx", onnx: ONNX_RUNTIME };
    expect(withWebgpu(tfjs, true)).toEqual({ ...tfjs, webgpu: TFJS_WEBGPU });
    expect(withWebgpu(onnx, true)).toEqual({ ...onnx, webgpu: ONNX_WEBGPU });
    expect(withWebgpu(withWebgpu(onnx, true), false)).toEqual(onnx);
    expect(withWebgpu({ version: "v", backend: "classical" }, true)).toEqual({ version: "v", backend: "classical" });
    expect(libraryOf(tfjs).webgpu).toBeNull();
    expect(libraryOf(withWebgpu(tfjs, true)).webgpu?.files).toEqual([TFJS_WEBGPU_URL]);
    expect(libraryOf(withWebgpu(onnx, true)).webgpu?.files).toEqual([ORT_WEBGPU_URL, ...ORT_WEBGPU_ENGINE_FILES.map((file) => ORT_BASE_URL + file)]);
  });

  it("are off in a deployment unless it says otherwise", () => {
    expect(DEFAULT_FORMAT.webgpu).toBe(false);
    expect(readFormat({}).webgpu).toBe(false);
    expect(readFormat({ webgpu: "yes" }).webgpu).toBe(false);
    expect(readFormat({ webgpu: true }).webgpu).toBe(true);
  });
});

describe("a bundle built with WebGPU", () => {
  it("names the build in its manifest and README, still loads the usual library first, and keeps the WebGPU files offline only once fetched", async () => {
    const artifact = await trainedArtifact("binary");
    const { resolveSignature } = await import("@/lib/deploy/signature/resolve");
    const signature = resolveSignature({ artifact }).signature;
    const runtime = await runtimeFromDisk();
    for (const backend of ["tfjs", "onnx"] as const) {
      const plain = await buildBundle({ artifact, signature, runtime, backend, app: { offline: true } }, tf);
      const gpu = await buildBundle({ artifact, signature, runtime, backend, app: { offline: true }, webgpu: true }, tf);
      expect(plain.manifest.runtime).not.toHaveProperty("webgpu");
      expect(gpu.manifest.runtime).toMatchObject({ webgpu: backend === "onnx" ? ONNX_WEBGPU : TFJS_WEBGPU });
      // The page's own tag is the usual library's: the WebGPU build is added by the runtime, on a browser that has WebGPU.
      const html = decodeText(gpu.files.find((f) => f.path === "index.html")!);
      expect(html).toContain(backend === "onnx" ? ORT_URL : TFJS_URL);
      expect(html).not.toContain("webgpu");
      expect(decodeText(gpu.files.find((f) => f.path === "README.md")!)).toContain("On a browser with WebGPU");
      expect(decodeText(plain.files.find((f) => f.path === "README.md")!)).not.toContain("WebGPU");
      // The same sample inputs and answers: the option changes what runs the model, not what it is held to.
      expect(decodeText(gpu.files.find((f) => f.path === "tests.json")!)).toBe(decodeText(plain.files.find((f) => f.path === "tests.json")!));
      const worker = decodeText(gpu.files.find((f) => f.path === "sw.js")!);
      const library = /const LIBRARY = (.*);/.exec(worker)![1];
      const whenFetched = JSON.parse(/const WHEN_FETCHED = (.*);/.exec(worker)![1]) as string[];
      expect(whenFetched).toEqual(libraryOf(gpu.manifest.runtime).webgpu!.files);
      expect(library).not.toContain("webgpu");
      expect(decodeText(plain.files.find((f) => f.path === "sw.js")!)).not.toContain("WHEN_FETCHED");
    }
  });
});

// ── The page side ──

type ScriptTag = { src?: string; integrity?: string; crossOrigin?: string; onload?: () => void; onerror?: () => void };

/** A browser with WebGPU (or without), whose script tags run `onScript` instead of fetching anything. */
function fakeBrowser({ gpu, onScript }: { gpu: boolean; onScript?: (tag: ScriptTag) => boolean }) {
  const adapter = vi.fn(async () => ({}));
  const added: ScriptTag[] = [];
  vi.stubGlobal("navigator", gpu ? { gpu: { requestAdapter: adapter } } : {});
  vi.stubGlobal("document", {
    createElement: () => ({}) as ScriptTag,
    head: {
      appendChild: (tag: ScriptTag) => {
        added.push(tag);
        setTimeout(() => ((onScript?.(tag) ?? false) ? tag.onload?.() : tag.onerror?.()), 0);
      },
    },
  });
  return { adapter, added };
}

/** The loader is imported afresh for each test, so a build one test "loaded" is not still on the page in the next. */
async function freshLoader() {
  vi.resetModules();
  return (await import("@/lib/deploy/runtime/model")).loadModel;
}

describe("a page whose model runs on TF.js, published with WebGPU", () => {
  let files: ReturnType<typeof asMemoryFiles>;
  beforeEach(async () => {
    const artifact = await trainedArtifact("softmax");
    const { resolveSignature } = await import("@/lib/deploy/signature/resolve");
    const bundle = await buildBundle({ artifact, signature: resolveSignature({ artifact }).signature, runtime: await runtimeFromDisk(), webgpu: true }, tf);
    files = asMemoryFiles(bundle.files);
    vi.stubGlobal("tf", tf);
    await tf.setBackend("cpu");
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await tf.setBackend("cpu");
    if (tf.findBackendFactory("webgpu")) {
      for (const kernel of tf.getKernelsForBackend("webgpu")) tf.unregisterKernel(kernel.kernelName, "webgpu");
      tf.removeBackend("webgpu");
    }
  });

  /** What TF.js's WebGPU back end does to the page's TF.js, with the CPU's kernels standing in for the GPU's. */
  const registerStandIn = (tag: ScriptTag) => {
    if (tag.src !== TFJS_WEBGPU_URL || tag.integrity !== TFJS_WEBGPU_INTEGRITY || tag.crossOrigin !== "anonymous") return false;
    tf.registerBackend("webgpu", () => tf.findBackendFactory("cpu")!() as never, 0);
    for (const kernel of tf.getKernelsForBackend("cpu")) tf.registerKernel({ ...kernel, backendName: "webgpu" });
    return true;
  };

  it("runs on WebGPU where the browser has it and the sample answers match there", async () => {
    const loadModel = await freshLoader();
    const browser = fakeBrowser({ gpu: true, onScript: registerStandIn });
    const model = await loadModel({ tf, source: memorySource(files), webgpu: true });
    expect(model.backend).toBe("webgpu");
    expect(model.engineNote).toBeUndefined();
    expect(browser.added.map((tag) => tag.src)).toEqual([TFJS_WEBGPU_URL]);
    expect((await model.runTests()).failures).toEqual([]);
    model.dispose();
  });

  it("runs as usual, and says why, on a browser without WebGPU or when the back end does not load", async () => {
    let loadModel = await freshLoader();
    fakeBrowser({ gpu: false });
    const without = await loadModel({ tf, source: memorySource(files), webgpu: true });
    expect(without.backend).toBe("cpu");
    expect(without.engineNote).toMatch(/no WebGPU/);
    without.dispose();

    loadModel = await freshLoader();
    fakeBrowser({ gpu: true, onScript: () => false });
    const refused = await loadModel({ tf, source: memorySource(files), webgpu: true });
    expect(refused.backend).toBe("cpu");
    expect(refused.engineNote).toMatch(/^WebGPU was not used: the model could not run on it \(Could not load .*tf-backend-webgpu/);
    expect(tf.getBackend()).toBe("cpu");
    expect((await refused.runTests()).failures).toEqual([]);
    refused.dispose();
  });

  it("is not asked about WebGPU unless the page asks (the Studio's checks and preview never do)", async () => {
    const loadModel = await freshLoader();
    const browser = fakeBrowser({ gpu: true, onScript: registerStandIn });
    const model = await loadModel({ tf, source: memorySource(files) });
    expect(model.backend).toBe("cpu");
    expect(model.engineNote).toBeUndefined();
    expect(browser.adapter).not.toHaveBeenCalled();
    expect(browser.added).toEqual([]);
    model.dispose();
  });
});

describe("a page whose model runs on ONNX Runtime, published with WebGPU", () => {
  const node = ort as unknown as Ort;
  /** onnxruntime-node as a page's ONNX Runtime: on the processor whatever is asked for, its answers moved by `shift` (a GPU that gets them wrong). */
  const pageOrt = (label: string, shift = 0): Ort & { label: string; asked: unknown[] } => {
    const asked: unknown[] = [];
    return {
      label,
      asked,
      Tensor: node.Tensor,
      InferenceSession: {
        create: async (bytes, options) => {
          asked.push(options?.executionProviders);
          const session = await node.InferenceSession.create(bytes, { executionProviders: ["cpu"] });
          if (!shift) return session;
          return {
            inputNames: session.inputNames,
            outputNames: session.outputNames,
            run: async (feeds: Record<string, OrtTensor>) => {
              const out = await session.run(feeds);
              return Object.fromEntries(Object.entries(out).map(([name, t]) => [name, { ...t, dims: t.dims, type: t.type, data: Float32Array.from(t.data as Float32Array, (v) => v + shift) }]));
            },
          } satisfies OrtSession;
        },
      },
    };
  };
  let files: ReturnType<typeof asMemoryFiles>;
  beforeEach(async () => {
    const artifact = await trainedArtifact("multi");
    const { resolveSignature } = await import("@/lib/deploy/signature/resolve");
    const bundle = await buildBundle({ artifact, signature: resolveSignature({ artifact }).signature, runtime: await runtimeFromDisk(), backend: "onnx", webgpu: true }, tf);
    files = asMemoryFiles(bundle.files);
  });
  afterEach(() => vi.unstubAllGlobals());

  /** The WebGPU build's script: it puts its own `ort` on the page, as the real one does. */
  const webgpuBuild = (gpuOrt: Ort) => (tag: ScriptTag) => {
    if (tag.src !== ORT_WEBGPU_URL || tag.integrity !== ORT_WEBGPU_INTEGRITY) return false;
    (globalThis as { ort?: Ort }).ort = gpuOrt;
    return true;
  };

  it("runs on the WebGPU build where the browser has it, and leaves the page's own ONNX Runtime where it was", async () => {
    const loadModel = await freshLoader();
    const usual = pageOrt("usual");
    const gpu = pageOrt("gpu");
    vi.stubGlobal("ort", usual);
    fakeBrowser({ gpu: true, onScript: webgpuBuild(gpu) });
    const model = await loadModel({ ort: usual, source: memorySource(files), webgpu: true });
    expect(model.backend).toBe("onnx-webgpu");
    expect(model.engineNote).toBeUndefined();
    expect(gpu.asked).toEqual([["webgpu"]]);
    expect(usual.asked).toEqual([]);
    expect((globalThis as { ort?: unknown }).ort).toBe(usual);
    model.dispose();
  });

  it("goes back to the usual engine when the answers on WebGPU are not the Studio's, without downloading the model again", async () => {
    const loadModel = await freshLoader();
    const usual = pageOrt("usual");
    const wrong = pageOrt("gpu", 0.25);
    vi.stubGlobal("ort", usual);
    fakeBrowser({ gpu: true, onScript: webgpuBuild(wrong) });
    const source = memorySource(files);
    const read = vi.spyOn(source, "read");
    const model = await loadModel({ ort: usual, source, webgpu: true });
    expect(model.backend).toBe("onnx-wasm");
    expect(model.engineNote).toMatch(/^WebGPU was not used: on it, the model answered \d+ of its \d+ sample inputs differently from the Studio\. The model runs on the usual engine\.$/);
    expect(wrong.asked).toEqual([["webgpu"]]);
    expect(usual.asked).toEqual([["wasm"]]);
    expect(read.mock.calls.filter(([path]) => path === "model/model.onnx")).toHaveLength(1);
    expect((await model.runTests()).failures).toEqual([]);
    model.dispose();
  });

  it("stays on the settings a page hands in (the Studio's frames), and on the usual engine where there is no WebGPU", async () => {
    let loadModel = await freshLoader();
    const usual = pageOrt("usual");
    const browser = fakeBrowser({ gpu: true, onScript: webgpuBuild(pageOrt("gpu")) });
    const framed = await loadModel({ ort: usual, onnx: { session: { executionProviders: ["wasm"] } }, source: memorySource(files), webgpu: true });
    expect(framed.backend).toBe("onnx-wasm");
    expect(browser.added).toEqual([]);
    framed.dispose();

    loadModel = await freshLoader();
    fakeBrowser({ gpu: false });
    const without = await loadModel({ ort: usual, source: memorySource(files), webgpu: true });
    expect(without.backend).toBe("onnx-wasm");
    expect(without.engineNote).toMatch(/no WebGPU/);
    without.dispose();
  });
});
