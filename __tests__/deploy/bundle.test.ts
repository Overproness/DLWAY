// Bundles, built from real trained models and read back three ways: by plain TF.js with no DLWAY code (the files are standard),
// by the runtime that ships, and as one HTML file in a DOM.

import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import * as tf from "@tensorflow/tfjs";
import { unzipSync } from "fflate";
import { buildBundle } from "@/lib/deploy/bundle/build";
import { decodeText, jsonFile, sha256, type BundleFile } from "@/lib/deploy/bundle/files";
import type { BundleManifest, BundleTestFile } from "@/lib/deploy/bundle/manifest";
import { zipBundle } from "@/lib/deploy/bundle/zip";
import { fetchSource, memorySource } from "@/lib/deploy/runtime/files";
import { loadModel, readManifest } from "@/lib/deploy/runtime/model";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import { singleFileHtml } from "@/lib/deploy/targets/singleFile";
import { builtBundle, runtimeFromDisk, trainedArtifact } from "./helpers";

const filesOf = (files: BundleFile[]) => Object.fromEntries(files.map((f) => [f.path, f.bytes]));
const find = (files: BundleFile[], path: string) => files.find((f) => f.path === path)!;

describe("what a bundle holds", () => {
  it("lists every file, in path order, with the hash of each", async () => {
    const { bundle } = await builtBundle("binary");
    const paths = bundle.files.map((f) => f.path);
    expect(paths[0]).toBe("dlway.json");
    expect(paths.slice(1)).toEqual([...paths.slice(1)].sort());
    for (const expected of ["index.html", "README.md", "tests.json", "model/model.json", "runtime/dlway-runtime.js"]) expect(paths).toContain(expected);
    expect(paths.some((p) => /^model\/group1-shard1of1\.bin$/.test(p))).toBe(true);

    const manifest = JSON.parse(decodeText(find(bundle.files, "dlway.json"))) as BundleManifest;
    expect(manifest.files.map((f) => f.path)).toEqual(paths.slice(1));
    for (const entry of manifest.files) {
      const file = find(bundle.files, entry.path);
      expect(entry.size).toBe(file.bytes.length);
      expect(entry.hash).toBe(await sha256(file.bytes));
    }
    expect(bundle.hash).toBe(await sha256(find(bundle.files, "dlway.json").bytes));
  });

  it("is the same bytes every time it is built from the same model", async () => {
    const artifact = await trainedArtifact("softmax");
    const runtime = await runtimeFromDisk();
    const { signature } = resolveSignature({ artifact });
    const first = await buildBundle({ artifact, signature, runtime }, tf);
    const second = await buildBundle({ artifact, signature, runtime }, tf);
    expect(second.hash).toBe(first.hash);
    expect(second.files.map((f) => f.path)).toEqual(first.files.map((f) => f.path));
  });

  it("names a different bundle when the model, or what it is called, differs", async () => {
    const a = await trainedArtifact("binary", "one");
    const b = await trainedArtifact("binary", "two");
    const runtime = await runtimeFromDisk();
    const hashOf = async (artifact: typeof a, name?: string) => (await buildBundle({ artifact, signature: resolveSignature({ artifact }).signature, runtime, name }, tf)).hash;
    expect(await hashOf(a)).not.toBe(await hashOf(b));
    expect(await hashOf(a, "renamed")).not.toBe(await hashOf(a));
  });

  it("carries the signature, the runtime's version, and the pinned TF.js with its hash", async () => {
    const { bundle } = await builtBundle("binary");
    const manifest = bundle.manifest;
    if (manifest.runtime.backend !== "tfjs") throw new Error("expected a TF.js bundle");
    expect(manifest.kind).toBe("dlway-bundle");
    expect(manifest.signature.outputs[0]).toMatchObject({ kind: "binary", labels: ["no", "yes"] });
    expect(manifest.runtime.tfjs.integrity).toMatch(/^sha384-/);
    expect(manifest.runtime.version).toMatch(/^[0-9a-f]{12}$/);
    expect(manifest.model).toMatchObject({ format: "tfjs-layers", url: "model/model.json" });
    expect(decodeText(find(bundle.files, "index.html"))).toContain(`integrity="${manifest.runtime.tfjs.integrity}"`);
  });

  it("never writes a column or a model name into the page as markup", async () => {
    const artifact = { ...(await trainedArtifact("binary")), modelName: '<img src=x onerror="alert(1)">', featureNames: ['"><script>alert(1)</script>', "b"] };
    const bundle = await buildBundle({ artifact, signature: resolveSignature({ artifact }).signature, runtime: await runtimeFromDisk() }, tf);
    const html = decodeText(find(bundle.files, "index.html"));
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(decodeText(find(bundle.files, "dlway.json"))).toContain('"><script>alert(1)</script>'); // data, not markup: the page builds its form with DOM calls
  });
});

describe("the model files are standard TF.js files", () => {
  it("load with plain TF.js and no DLWAY code, and answer as the model did", async () => {
    const { artifact, bundle } = await builtBundle("softmax");
    const served = filesOf(bundle.files);
    const fetchFunc = (async (url: string) => {
      const path = new URL(url).pathname.slice(1);
      const bytes = served[path];
      return bytes ? new Response(bytes as BlobPart, { status: 200 }) : new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;
    const viaFiles = await tf.loadLayersModel("http://bundle.test/model/model.json", { fetchFunc });

    const { deserializeModelArtifact } = await import("@/lib/ml/modelArtifact");
    const original = await deserializeModelArtifact(artifact);
    const input = tf.tensor2d([[0.3, 0.8]]);
    const a = Array.from(await (viaFiles.predict(input) as tf.Tensor).data());
    const b = Array.from(await (original.predict(input) as tf.Tensor).data());
    input.dispose();
    expect(a).toEqual(b);
  });
});

describe("the runtime, reading a bundle", () => {
  it("answers a binary model with its class names, and agrees with the model on the numbers", async () => {
    const { artifact, bundle } = await builtBundle("binary");
    const model = await loadModel({ tf, source: memorySource(filesOf(bundle.files)) });
    const answer = await model.predict({ x: 0.9, y: 0.2 });

    const { deserializeModelArtifact } = await import("@/lib/ml/modelArtifact");
    const original = await deserializeModelArtifact(artifact);
    const p = (await (original.predict(tf.tensor2d([[0.9, 0.2]])) as tf.Tensor).data())[0];
    const result = answer.prediction;
    expect(result.kind).toBe("binary");
    if (result.kind !== "binary") return;
    expect(result.probability).toBeCloseTo(p, 6);
    expect(result.label).toBe(p >= 0.5 ? "yes" : "no");
    expect(result.scores.no + result.scores.yes).toBeCloseTo(1, 6);
    expect(result.top.map((t) => t.label)).toEqual(p >= 0.5 ? ["yes", "no"] : ["no", "yes"]);
    model.dispose();
  });

  it("answers a three-class model, a regression model, and a model with two outputs", async () => {
    const softmax = await loadModel({ tf, source: memorySource(filesOf((await builtBundle("softmax")).bundle.files)) });
    const classes = (await softmax.predict({ x: 0.1, y: 0.5 })).prediction;
    expect(classes.kind).toBe("classes");
    if (classes.kind === "classes") {
      expect(Object.keys(classes.scores).sort()).toEqual(["high", "low", "mid"]);
      expect(Object.values(classes.scores).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
    }
    const regression = await loadModel({ tf, source: memorySource(filesOf((await builtBundle("regression")).bundle.files)) });
    expect((await regression.predict({ x: 0.5, y: 0.5 })).prediction.kind).toBe("number");
    const multi = await loadModel({ tf, source: memorySource(filesOf((await builtBundle("multi")).bundle.files)) });
    const both = await multi.predict({ x: 0.5, y: 0.5 });
    expect(Object.keys(both)).toEqual(["species", "total"]);
    expect(both.species.kind).toBe("classes");
    expect(both.total.kind).toBe("number");
  });

  it("reads a bundle fetched from an address just as it reads one held in memory", async () => {
    const { bundle } = await builtBundle("binary");
    const served = filesOf(bundle.files);
    const fetchFn = (async (url: string) => (served[url.replace("https://site.test/", "")] ? new Response(served[url.replace("https://site.test/", "")] as BlobPart) : new Response("no", { status: 404 }))) as unknown as typeof fetch;
    const model = await loadModel({ tf, source: fetchSource("https://site.test/", fetchFn) });
    const direct = await loadModel({ tf, source: memorySource(served) });
    expect(await model.predictRaw({ x: 0.4, y: 0.6 })).toEqual(await direct.predictRaw({ x: 0.4, y: 0.6 }));
  });

  it("refuses a missing or foreign dlway.json, and a newer format, saying what is wrong", async () => {
    await expect(readManifest(memorySource({}))).rejects.toThrow(/Could not read dlway\.json/);
    await expect(readManifest(memorySource({ "dlway.json": "{}" }))).rejects.toThrow(/not a DLWAY bundle/);
    await expect(readManifest(memorySource({ "dlway.json": JSON.stringify({ kind: "dlway-bundle", formatVersion: 2 }) }))).rejects.toThrow(/format 2/);
  });

  it("asks for a value rather than quietly using 0", async () => {
    const { bundle } = await builtBundle("binary");
    const model = await loadModel({ tf, source: memorySource(filesOf(bundle.files)) });
    await expect(model.predict({ x: 0.5 })).rejects.toThrow("Enter a value for Y.");
    await expect(model.predict({ x: 0.5, y: "abc" })).rejects.toThrow('Y must be a number, not "abc".');
  });

  it("does not leak tensors", async () => {
    const { bundle } = await builtBundle("multi");
    const model = await loadModel({ tf, source: memorySource(filesOf(bundle.files)) });
    await model.predict({ x: 0.5, y: 0.5 });
    const before = tf.memory().numTensors;
    for (let i = 0; i < 5; i++) await model.predict({ x: 0.1 * i, y: 0.5 });
    expect(tf.memory().numTensors).toBe(before);
  });
});

describe("the bundle's own test cases", () => {
  it("pass in a copy of the bundle, and name the inputs they ran", async () => {
    const { bundle } = await builtBundle("binary");
    const model = await loadModel({ tf, source: memorySource(filesOf(bundle.files)) });
    const report = await model.runTests();
    expect(report).toMatchObject({ skipped: false, failures: [] });
    expect(report.total).toBe(bundle.testCount);
    const file = JSON.parse(decodeText(find(bundle.files, "tests.json"))) as BundleTestFile;
    expect(file.cases.map((c) => c.label)).toContain("all zeros");
    expect(file.cases.map((c) => c.label)).toContain("the starting values");
  });

  it("fail when a copy answers differently, saying which case and by how much", async () => {
    const { bundle } = await builtBundle("binary");
    const tests = JSON.parse(decodeText(find(bundle.files, "tests.json"))) as BundleTestFile;
    tests.cases[0].expected = tests.cases[0].expected.map((row) => row.map((v) => v + 0.2));
    const altered = { ...filesOf(bundle.files), "tests.json": jsonFile("tests.json", tests).bytes };
    const report = await (await loadModel({ tf, source: memorySource(altered) })).runTests();
    expect(report.passed).toBe(report.total - 1);
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0].label).toBe(tests.cases[0].label);
    expect(report.failures[0].worstDifference).toBeCloseTo(0.2, 3);
  });

  it("fail when the weights in a copy are not the model's", async () => {
    const { bundle } = await builtBundle("softmax");
    const shard = find(bundle.files, "model/group1-shard1of1.bin");
    const broken = new Uint8Array(shard.bytes.length); // zero weights
    const report = await (await loadModel({ tf, source: memorySource({ ...filesOf(bundle.files), [shard.path]: broken }) })).runTests();
    expect(report.failures.length).toBeGreaterThan(0);
  });

  it("are seeded by the model, and keep a model's data out of a bundle", async () => {
    const { bundle } = await builtBundle("binary");
    const tests = decodeText(find(bundle.files, "tests.json"));
    // Only values the signature made up: no dataset was ever given to the builder.
    expect(JSON.parse(tests).cases.every((c: { kind: string }) => ["values", "zeros", "text"].includes(c.kind))).toBe(true);
  });
});

describe("the zip", () => {
  it("holds the folder as a host expects it, and is the same bytes every time", async () => {
    const { bundle } = await builtBundle("binary");
    const zip = await zipBundle(bundle.files, "my-model");
    const unzipped = unzipSync(zip);
    expect(Object.keys(unzipped).sort()).toEqual(bundle.files.map((f) => `my-model/${f.path}`).sort());
    expect(Array.from(unzipped["my-model/dlway.json"])).toEqual(Array.from(find(bundle.files, "dlway.json").bytes));
    expect(Array.from(await zipBundle(bundle.files, "my-model"))).toEqual(Array.from(zip));
  });
});

describe("the single-file page, run in a DOM", () => {
  /** Opens the page the way a browser would, with a TF.js that runs on the CPU, and returns once the model is loaded. */
  async function open(html: string) {
    // The page's own scripts run as they would in a browser. The TF.js tag is not fetched (jsdom loads no resources by default);
    // the page gets the CPU TF.js this test already has instead.
    const dom = new JSDOM(html, {
      runScripts: "dangerously",
      beforeParse(window) {
        // jsdom is a second JavaScript realm: its typed arrays, and the arrays its JSON.parse makes, are not Node's, and TF.js (loaded in
        // Node's) tests for its own with `instanceof`. A browser has one realm, so the page is given Node's.
        Object.assign(window, { tf, JSON, Array, ArrayBuffer, Uint8Array, Float32Array, Int32Array, TextEncoder, TextDecoder });
      },
    });
    for (let i = 0; i < 400 && !dom.window.document.querySelector("button"); i++) await new Promise((r) => setTimeout(r, 10));
    return dom;
  }
  const settle = async (done: () => boolean) => {
    for (let i = 0; i < 400 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
  };

  it("builds a form from the signature, runs the model, and shows its answer with the class names", async () => {
    const { bundle } = await builtBundle("binary");
    const dom = await open(singleFileHtml(bundle.name, bundle.files));
    const document = dom.window.document;
    const inputs = Array.from(document.querySelectorAll<HTMLInputElement>("input[data-field]"));
    expect(inputs.map((i) => i.getAttribute("data-field"))).toEqual(["x", "y"]);
    inputs[0].value = "0.9";
    inputs[1].value = "0.2";
    document.querySelector("button")!.click();
    await settle(() => !!document.querySelector(".result"));
    const result = document.querySelector(".result")!.textContent ?? "";
    expect(["yes", "no"]).toContain(document.querySelector(".result .big")!.textContent);
    expect(Array.from(document.querySelectorAll(".result .row .name"), (n) => n.textContent).sort()).toEqual(["no", "yes"]);
    expect(result).toMatch(/\d+\.\d%/);
    expect(result).not.toMatch(/class_\d/);
    expect(document.title).toBe("binary-model");
  });

  it("says what is missing instead of answering", async () => {
    const { bundle } = await builtBundle("binary");
    const dom = await open(singleFileHtml(bundle.name, bundle.files));
    const document = dom.window.document;
    document.querySelector("button")!.click();
    await settle(() => !!document.querySelector(".error"));
    expect(document.querySelector(".error")!.textContent).toBe("Enter a value for X.");
  });

  it("shows every output of a model with two outputs", async () => {
    const { bundle } = await builtBundle("multi");
    const dom = await open(singleFileHtml(bundle.name, bundle.files));
    const document = dom.window.document;
    for (const input of Array.from(document.querySelectorAll<HTMLInputElement>("input[data-field]"))) input.value = "0.5";
    document.querySelector("button")!.click();
    await settle(() => document.querySelectorAll(".result").length === 2);
    expect(Array.from(document.querySelectorAll(".result h3")).map((h) => h.textContent)).toEqual(["species", "total"]);
  });

  it("carries the model, the runtime and the page's code in the one file, with the TF.js tag held to its hash", async () => {
    const { bundle } = await builtBundle("binary");
    const html = singleFileHtml(bundle.name, bundle.files);
    expect(html).toContain("DLWAY.mountApp");
    expect(html).toMatch(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@tensorflow\/tfjs@[\d.]+\/dist\/tf\.min\.js" integrity="sha384-[^"]+" crossorigin="anonymous"><\/script>/);
    // Only the page's own script elements: the TF.js tag, the runtime, and the mount script.
    expect(html.match(/<\/script>/g)).toHaveLength(3);
    // The runtime is inside the page, not a file beside it.
    expect(html).not.toContain('src="runtime/dlway-runtime.js"');
  });
});
