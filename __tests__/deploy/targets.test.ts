// What a bundle is handed on as: each target's files, the types and snippets written for a developer, the model card, the page that works
// offline, the warnings about what is about to go public, the widget in someone else's page, and what a model costs to run.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import * as tf from "@tensorflow/tfjs";
import ts from "typescript";
import { unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { buildBundle } from "@/lib/deploy/bundle/build";
import { asMemoryFiles, decodeText, type BundleFile } from "@/lib/deploy/bundle/files";
import { zipBundle } from "@/lib/deploy/bundle/zip";
import { modelCardMarkdown } from "@/lib/deploy/card";
import { personalDataIn, reviewBundle, visitorBytes } from "@/lib/deploy/checks/review";
import { memorySource } from "@/lib/deploy/runtime/files";
import { measureBackends } from "@/lib/deploy/runtime/measure";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import { ADDRESS_PLACEHOLDER, folderAddress, iframeSnippet, widgetSnippet } from "@/lib/deploy/targets/embed";
import { buildTarget, TARGETS, type TargetId } from "@/lib/deploy/targets";
import { snippets } from "@/lib/deploy/targets/snippets";
import { typeDeclarations } from "@/lib/deploy/targets/types";
import { builtBundle, runtimeDir, runtimeFromDisk, trainedArtifact, type Kind } from "./helpers";

// These build bundles, and one of them compiles TypeScript: with the whole suite running at once they take longer than the default five seconds.
vi.setConfig({ testTimeout: 60_000 });

const text = (files: BundleFile[], path: string) => decodeText(files.find((f) => f.path === path)!);
const paths = (files: BundleFile[]) => files.map((f) => f.path);
const PROFILE = { fields: { x: { min: 0, max: 1, default: 0.5 }, y: { min: 0, max: 1, default: 0.5 } } };

async function bundleOf(kind: Kind, app?: unknown, name?: string, from?: Awaited<ReturnType<typeof trainedArtifact>>) {
  const artifact = from ?? (await trainedArtifact(kind, name));
  const { signature } = resolveSignature({ artifact, corrections: PROFILE });
  return { artifact, bundle: await buildBundle({ artifact, signature, app, name, runtime: await runtimeFromDisk() }, tf) };
}

describe("each target", () => {
  it("lists five, each made from the same bundle", () => {
    expect(TARGETS.map((t) => t.id)).toEqual(["webApp", "singleFile", "widget", "module", "modelFiles"]);
  });

  it("web app: the bundle itself, as a zip named for the model", async () => {
    const { bundle } = await builtBundle("binary");
    const out = buildTarget("webApp", bundle);
    expect(out).toMatchObject({ zipped: true, downloadName: "binary-model.zip" });
    expect(paths(out.files)).toEqual(paths(bundle.files));
    expect(out.bytes).toBe(bundle.files.reduce((s, f) => s + f.bytes.length, 0));
    const unzipped = unzipSync(await zipBundle(out.files, "binary-model"));
    expect(Object.keys(unzipped)).toContain("binary-model/index.html");
  });

  it("single file: one HTML page, downloaded as it is", async () => {
    const { bundle } = await builtBundle("binary");
    const out = buildTarget("singleFile", bundle);
    expect(out).toMatchObject({ zipped: false, downloadName: "binary-model.html" });
    expect(paths(out.files)).toEqual(["binary-model.html"]);
    expect(text(out.files, "binary-model.html")).toContain("DLWAY.mountApp");
  });

  it("widget: the bundle, and a page that shows both ways to embed it", async () => {
    const { bundle } = await builtBundle("binary");
    const out = buildTarget("widget", bundle);
    expect(out.downloadName).toBe("binary-model-widget.zip");
    expect(paths(out.files)).toContain("runtime/dlway-widget.js");
    const embed = text(out.files, "embed.html");
    expect(embed).toContain('<script src="runtime/dlway-widget.js"></script>');
    expect(embed).toContain('<dlway-model src="./"></dlway-model>');
    expect(embed).toContain("<iframe");
  });

  it("module: the runtime as an ES module, the types, and the model; no page", async () => {
    const { bundle } = await builtBundle("binary");
    const out = buildTarget("module", bundle);
    expect(out.downloadName).toBe("binary-model-module.zip");
    expect(paths(out.files)).toEqual(expect.arrayContaining(["dlway-model.d.ts", "runtime/dlway-runtime.mjs", "dlway.json", "model/model.json", "tests.json", "README.md"]));
    expect(paths(out.files)).not.toContain("index.html");
    const readme = text(out.files, "README.md");
    for (const label of ["JavaScript", "React", "Vue", "Svelte"]) expect(readme).toContain(`## ${label}`);
  });

  it("model files: the model, its manifest and a model card, with no page or runtime", async () => {
    const { bundle } = await builtBundle("binary");
    const out = buildTarget("modelFiles", bundle, { trainedOn: "churn.csv", datasetVersion: 3 });
    expect(out.downloadName).toBe("binary-model-model.zip");
    expect(paths(out.files).some((p) => p.startsWith("runtime/") || p === "index.html")).toBe(false);
    expect(paths(out.files)).toEqual(expect.arrayContaining(["MODEL_CARD.md", "model/model.json", "dlway.json"]));
    expect(text(out.files, "MODEL_CARD.md")).toContain("churn.csv, version 3");
  });

  it("is the same bytes every time", async () => {
    const { bundle } = await builtBundle("softmax");
    for (const { id } of TARGETS) {
      const a = buildTarget(id as TargetId, bundle);
      const b = buildTarget(id as TargetId, bundle);
      expect(a.files.map((f) => Array.from(f.bytes))).toEqual(b.files.map((f) => Array.from(f.bytes)));
    }
  });
});

describe("the types written for a model", () => {
  /** Type-checks a file that uses the declarations the way a developer would, with the real TypeScript. */
  function check(declarations: string, usage: string): string[] {
    const files: Record<string, string> = { "/dlway-model.d.ts": declarations, "/use.ts": usage };
    const options: ts.CompilerOptions = { noEmit: true, strict: true, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2020.d.ts", "lib.dom.d.ts"], skipLibCheck: true };
    const host = ts.createCompilerHost(options);
    const read = host.readFile.bind(host);
    const exists = host.fileExists.bind(host);
    const source = host.getSourceFile.bind(host);
    host.fileExists = (name) => name in files || exists(name);
    host.readFile = (name) => files[name] ?? read(name);
    host.getSourceFile = (name, lang, ...rest) => (name in files ? ts.createSourceFile(name, files[name], lang) : source(name, lang, ...rest));
    const program = ts.createProgram(["/use.ts"], options, host);
    return ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
  }

  it("is valid TypeScript, accepts the model's own input, and knows its classes", async () => {
    const { bundle } = await bundleOf("binary");
    const d = typeDeclarations(bundle.manifest);
    expect(d).toContain('"no" | "yes"');
    expect(
      check(d, `import { load } from "./dlway-model";\nconst model = await load("./");\nconst answer = await model.predict({ x: 0.2, y: 0.9 });\nconst label: "no" | "yes" = answer[${JSON.stringify(bundle.manifest.signature.outputs[0].name)}].label;\nexport { label };`),
    ).toEqual([]);
  });

  it("rejects a class the model does not have, and a field it does not take", async () => {
    const { bundle } = await bundleOf("softmax");
    const d = typeDeclarations(bundle.manifest);
    const bad = check(d, `import { load } from "./dlway-model";\nconst model = await load();\nconst a = await model.predict({ x: 1, nope: 2 });\nconst name = Object.keys(a)[0] as keyof typeof a;\nconst l: "wrong" = a[name].label;\nexport { l };`);
    expect(bad.length).toBeGreaterThan(0);
  });

  it("writes every output of a model with two, and names that cannot break the file", async () => {
    const { bundle } = await bundleOf("multi");
    const d = typeDeclarations(bundle.manifest);
    expect(d).toContain('"species": { kind: "classes" | "binary"');
    expect(d).toContain('"total": { kind: "number"');
    expect(check(d, `import type { Output } from "./dlway-model";\nexport const f = (o: Output) => o.total.value + o.species.confidence;`)).toEqual([]);
    const hostile = typeDeclarations({ ...bundle.manifest, name: "x\n// injected" });
    expect(hostile.split("\n").filter((l) => l.startsWith("// injected"))).toEqual([]);
  });
});

describe("the snippets for a developer", () => {
  it("run the model on its own starting input in four frameworks", async () => {
    const { bundle } = await bundleOf("binary");
    const all = snippets(bundle.manifest, "https://me.github.io/churn/");
    expect(all.map((s) => s.id)).toEqual(["js", "react", "vue", "svelte"]);
    for (const snippet of all) {
      expect(snippet.code).toContain('load("https://me.github.io/churn/", { tf })');
      expect(snippet.code).toContain('"x": 0.5');
    }
    // The plain JavaScript one is real code: it parses.
    const js = all[0].code.replace(/^import .*$/gm, "");
    expect(ts.transpileModule(`async function f(tf, load) {${js}}`, { reportDiagnostics: true }).diagnostics).toEqual([]);
  });
});

describe("embedding a published model", () => {
  it("writes the widget and the iframe with the model's address, or a placeholder before there is one", async () => {
    const { bundle } = await bundleOf("binary");
    expect(widgetSnippet("https://me.github.io/churn")).toBe('<script src="https://me.github.io/churn/runtime/dlway-widget.js"></script>\n<dlway-model src="https://me.github.io/churn/"></dlway-model>');
    expect(widgetSnippet()).toContain(ADDRESS_PLACEHOLDER);
    expect(folderAddress("https://x.example/a#frag")).toBe("https://x.example/a/");
    const frame = iframeSnippet(bundle.manifest, "https://me.github.io/churn/");
    expect(frame).toContain('src="https://me.github.io/churn/"');
    expect(frame).toContain("event.data.dlway === \"resize\"");
    expect(frame).not.toContain("allow=");
  });

  it("asks the frame for the camera only when the model takes a picture", async () => {
    const artifact = await trainedArtifact("binary");
    const { signature } = resolveSignature({ artifact });
    const picture = { ...signature, input: { kind: "image", height: 8, width: 8, channels: 3, fit: "stretch", scale: "0..1" } } as typeof signature;
    const manifest = { ...(await builtBundle("binary")).bundle.manifest, signature: picture };
    expect(iframeSnippet(manifest)).toContain('allow="camera"');
  });

  it("escapes a title written to be a problem", async () => {
    const { bundle } = await bundleOf("binary", undefined, 'x"><script>alert(1)</script>');
    const embed = text(buildTarget("widget", bundle).files, "embed.html");
    expect(embed).not.toContain("<script>alert(1)");
    const index = text(bundle.files, "index.html");
    expect(index).not.toContain("<script>alert(1)");
  });
});

describe("a page that works offline", () => {
  it("adds a worker, a manifest and an icon, and registers the worker; and without the setting adds none", async () => {
    const off = await bundleOf("binary");
    for (const path of ["sw.js", "manifest.webmanifest", "icon.svg"]) expect(paths(off.bundle.files)).not.toContain(path);
    expect(text(off.bundle.files, "index.html")).not.toContain("serviceWorker");

    const { bundle } = await bundleOf("binary", { offline: true, page: { title: "Churn", tagline: "Stay or leave" }, look: { accent: "#0ea5e9" } });
    expect(paths(bundle.files)).toEqual(expect.arrayContaining(["sw.js", "manifest.webmanifest", "icon.svg"]));
    const index = text(bundle.files, "index.html");
    expect(index).toContain('<link rel="manifest" href="manifest.webmanifest">');
    expect(index).toContain("navigator.serviceWorker.register('sw.js')");
    const manifest = JSON.parse(text(bundle.files, "manifest.webmanifest"));
    expect(manifest).toMatchObject({ name: "Churn", short_name: "Churn", start_url: "./", display: "standalone", theme_color: "#0ea5e9" });
    expect(text(bundle.files, "icon.svg")).toContain('fill="#0ea5e9"');
    const worker = text(bundle.files, "sw.js");
    expect(worker).toContain('"dlway.json"');
    expect(worker).toContain('"model/model.json"');
    expect(worker).toContain("tf.min.js");
    expect(worker).not.toContain('"sw.js"');
  });

  it("names the cache after the content, so a new release opens a new one", async () => {
    const artifact = await trainedArtifact("binary");
    const a = await bundleOf("binary", { offline: true }, undefined, artifact);
    const b = await bundleOf("binary", { offline: true, page: { title: "Different" } }, undefined, artifact);
    const key = (files: BundleFile[]) => /const CACHE = "(dlway-[0-9a-f]+)"/.exec(text(files, "sw.js"))![1];
    expect(key(a.bundle.files)).not.toBe(key(b.bundle.files));
    expect(key((await bundleOf("binary", { offline: true }, undefined, artifact)).bundle.files)).toBe(key(a.bundle.files));
  });
});

describe("what the page says about itself to the outside world", () => {
  it("titles, describes and tags the page from its description, escaped", async () => {
    const { bundle } = await bundleOf("binary", { page: { title: 'A "quoted" <title>', tagline: "Will they stay?", socialImage: "https://x.example/card.png" }, look: { accent: "#123456" } });
    const index = text(bundle.files, "index.html");
    expect(index).toContain("<title>A &quot;quoted&quot; &lt;title&gt;</title>");
    expect(index).toContain('<meta name="description" content="Will they stay?">');
    expect(index).toContain('<meta property="og:image" content="https://x.example/card.png">');
    expect(index).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(index).toContain('<meta name="theme-color" content="#123456">');
  });

  it("is the same in the single file, which also carries app.json for the page to read", async () => {
    const { bundle } = await bundleOf("binary", { page: { title: "Churn", language: "de" } });
    const single = text(buildTarget("singleFile", bundle).files, "binary-model.html");
    expect(single).toContain("<title>Churn</title>");
    expect(single).toContain('<html lang="de">');
    expect(single).toContain('"app.json"');
  });
});

describe("the model card", () => {
  it("says what it is for, where it falls short, and what was recorded about training, and says so when nothing was", async () => {
    const { bundle } = await bundleOf("binary", { card: { summary: "Predicts churn.", intendedUse: "Triage.", limits: "Not for pricing.", license: "MIT" } });
    const card = modelCardMarkdown(bundle.manifest, bundle.app, { trainedOn: "churn.csv", datasetVersion: 3, targetColumn: "left", epochs: 12, trainedAt: Date.UTC(2026, 9, 12), metrics: { accuracy: 0.9123, valAccuracy: 0.88 } });
    expect(card).toContain("Predicts churn.");
    expect(card).toContain("**Licence:** MIT");
    expect(card).toContain("Triage.");
    expect(card).toContain("Not for pricing.");
    expect(card).toContain("**Data:** churn.csv, version 3");
    expect(card).toContain("2026-10-12");
    expect(card).toContain("Accuracy on the data held back during training: 0.8800");
    expect(card).toContain("not a separate test");

    const bare = modelCardMarkdown(bundle.manifest, { ...bundle.app, card: { summary: "", intendedUse: "", limits: "", license: "" } });
    expect(bare).toContain("**Licence:** not stated");
    expect(bare).toMatch(/## Training\n\nNot recorded\./);
    expect(bare).toMatch(/## Evaluation\n\nNot recorded\./);
  });
});

describe("the warnings before something goes public", () => {
  it("recognises an email address, a phone number and a card number, and leaves ordinary values alone", () => {
    expect(personalDataIn("write to ana@example.com")).toEqual(["an email address"]);
    expect(personalDataIn("call +44 20 7946 0958")).toEqual(["a phone number"]);
    expect(personalDataIn("pay with 4111 1111 1111 1111")).toEqual(["a card number"]);
    for (const harmless of ["29.9", "2024-01-15", "1234567890", "12, 29.9, 0", "version 3.4.5", "0.12345678"]) expect(personalDataIn(harmless)).toEqual([]);
  });

  it("warns about personal data in an example, in the description or in the card, and says where", async () => {
    const { bundle } = await bundleOf("binary", { examples: [{ label: "Ana", values: { x: "ana@example.com" } }] });
    const items = reviewBundle({ bundle, app: bundle.app, targets: ["webApp"], graphEditedSince: false });
    expect(items.find((i) => i.id === "personal-data")).toMatchObject({ severity: "warning", fix: { tab: "app" } });
    expect(items.find((i) => i.id === "personal-data")!.message).toMatch(/example "Ana".*email address/);

    const other = await bundleOf("binary", { page: { description: "Ask +1 (555) 010-7788" } });
    expect(reviewBundle({ bundle: other.bundle, app: other.bundle.app, targets: [], graphEditedSince: false }).find((i) => i.id === "personal-data")!.message).toMatch(/description.*phone number/);
  });

  it("notes a missing licence and limits, a design edited after training, and that the model can be downloaded", async () => {
    const { bundle } = await bundleOf("binary");
    const ids = (graphEditedSince: boolean) => reviewBundle({ bundle, app: bundle.app, targets: ["webApp"], graphEditedSince }).map((i) => i.id);
    expect(ids(false)).toEqual(["no-licence", "no-limits", "public-weights"]);
    expect(ids(true)).toContain("graph-edited");
    const filled = await bundleOf("binary", { card: { limits: "x", license: "MIT" } });
    expect(reviewBundle({ bundle: filled.bundle, app: filled.bundle.app, targets: [], graphEditedSince: false }).map((i) => i.id)).toEqual(["public-weights"]);
  });

  it("counts what a visitor downloads: the page, the runtime that draws it, and the model", async () => {
    const { bundle } = await bundleOf("binary");
    const expected = bundle.files.filter((f) => ["index.html", "app.json", "dlway.json", "runtime/dlway-runtime.js"].includes(f.path) || f.path.startsWith("model/")).reduce((s, f) => s + f.bytes.length, 0);
    expect(visitorBytes(bundle)).toBe(expected);
    // Not the widget, the module build, the README or the tests: a visitor never fetches them.
    expect(visitorBytes(bundle)).toBeLessThan(bundle.files.reduce((s, f) => s + f.bytes.length, 0));
  });
});

describe("what a model costs to run", () => {
  it("measures load time, memory and the time of one prediction on each back end it can, and says why it cannot use one", async () => {
    const { bundle } = await builtBundle("softmax");
    const results = await measureBackends({ tf, source: memorySource(asMemoryFiles(bundle.files)), backends: ["cpu", "no-such-backend"], runs: 3 });
    expect(results.map((r) => r.backend)).toEqual(["cpu", "no-such-backend"]);
    expect(results[0]).toMatchObject({ ok: true });
    expect(results[0].loadMs).toBeGreaterThan(0);
    expect(results[0].medianMs).toBeGreaterThanOrEqual(0);
    expect(results[0].memoryBytes).toBeGreaterThan(0);
    expect(results[1]).toMatchObject({ ok: false });
    expect(results[1].error).toBeTruthy();
    // TF.js is left on the back end it started with.
    expect(tf.getBackend()).toBe("cpu");
  });
});

describe("the widget in someone else's page", () => {
  it("draws the model's app in a shadow root, from the address in src, and leaves the page's own styles alone", async () => {
    const { bundle } = await bundleOf("binary", { page: { title: "Embedded churn" } });
    const files = asMemoryFiles(bundle.files);
    const runtime = await readFile(join(runtimeDir, JSON.parse(await readFile(join(runtimeDir, "latest.json"), "utf8")).version, "dlway-runtime.js"), "utf8");
    const widget = text(bundle.files, "runtime/dlway-widget.js");
    const dom = new JSDOM("<!DOCTYPE html><body><dlway-model src='http://models.test/churn'></dlway-model></body>", {
      runScripts: "dangerously",
      beforeParse(window) {
        Object.assign(window, { tf, JSON, Array, ArrayBuffer, Uint8Array, Float32Array, Int32Array, TextEncoder, TextDecoder });
        // The files of a published folder, served from memory at its address.
        Object.assign(window, {
          fetch: async (url: string) => {
            const file = files[String(url).replace("http://models.test/churn/", "")];
            return file ? { ok: true, status: 200, arrayBuffer: async () => file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), text: async () => new TextDecoder().decode(file) } : { ok: false, status: 404 };
          },
        });
      },
    });
    // As scripts, the way a browser runs them: the runtime is strict code, which an eval would keep to itself.
    for (const code of [runtime, widget]) {
      const script = dom.window.document.createElement("script");
      script.textContent = code;
      dom.window.document.head.append(script);
    }
    const element = dom.window.document.querySelector("dlway-model")!;
    for (let i = 0; i < 300 && !element.shadowRoot?.querySelector("h1"); i++) await new Promise((r) => setTimeout(r, 10));
    expect(element.shadowRoot!.textContent).toContain("Embedded churn");
    expect(element.shadowRoot!.querySelector("h1")!.textContent).toBe("Embedded churn");
    // The page's styles live inside the shadow root, not in the page's head.
    expect(element.shadowRoot!.getElementById("dlway-app-styles")).not.toBeNull();
    expect(dom.window.document.getElementById("dlway-app-styles")).toBeNull();
    // Drawn as a block inside the page, not to fill the window.
    expect(element.shadowRoot!.querySelector(".dlway-app")!.getAttribute("data-theme")).toBe("auto");
    expect(element.shadowRoot!.getElementById("dlway-app-styles")!.textContent).not.toContain("min-height:100vh");
  });

  it("says what is wrong when it has no address", async () => {
    const { bundle } = await bundleOf("binary");
    const dom = new JSDOM("<!DOCTYPE html><body><dlway-model></dlway-model></body>", { runScripts: "dangerously" });
    const script = dom.window.document.createElement("script");
    script.textContent = text(bundle.files, "runtime/dlway-widget.js");
    dom.window.document.head.append(script);
    expect(dom.window.document.querySelector("dlway-model")!.shadowRoot!.textContent).toContain("needs a src");
  });
});
