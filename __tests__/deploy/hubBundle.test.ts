// A Hugging Face model's bundle: the files, the manifest that names each by hash, the same bytes for the same inputs, the checks on it, the forms it is handed on in, and what
// a person is told before it goes public.

import { describe, expect, it } from "vitest";
import { decodeText, sha256, type BundleFile } from "@/lib/deploy/bundle/files";
import { isHubBundle, buildHubBundle, type HubBundle } from "@/lib/deploy/hub/bundle";
import { runHubChecks } from "@/lib/deploy/hub/checks";
import { parseHubFacts, type HubFacts } from "@/lib/deploy/hub/facts";
import { reviewHubBundle } from "@/lib/deploy/hub/review";
import { startingSource } from "@/lib/deploy/hub/start";
import { HUB_STRINGS, readHubSource, resolveHubStrings, type HubManifest, type HubSource } from "@/lib/deploy/hub/source";
import { buildHubTarget, HUB_TARGET_IDS, hubIframeSnippet, hubTargetProblem, singleFileHubHtml } from "@/lib/deploy/hub/targets";
import { TRANSFORMERS_URL } from "@/lib/deploy/pins";
import { hubRuntimeFromDisk } from "./helpers";

const file = (rfilename: string, size: number) => ({ rfilename, size });
const FACTS_JSON = {
  id: "Xenova/mobilebert-uncased-mnli",
  sha: "0123456789abcdef0123456789abcdef01234567",
  pipeline_tag: "zero-shot-classification",
  tags: ["transformers.js", "license:mit"],
  downloads: 1000,
  gated: false,
  config: { model_type: "mobilebert" },
  siblings: [file("config.json", 900), file("tokenizer.json", 700000), file("tokenizer_config.json", 300), file("onnx/model.onnx", 100_000_000), file("onnx/model_quantized.onnx", 25_000_000)],
};
const facts = (patch: Record<string, unknown> = {}): HubFacts => parseHubFacts("Xenova/mobilebert-uncased-mnli", { ...FACTS_JSON, ...patch });

async function build(source?: Partial<HubSource>, options: { facts?: HubFacts | null; app?: unknown; name?: string; weights?: BundleFile[]; strings?: unknown } = {}): Promise<HubBundle> {
  const known = options.facts === undefined ? facts() : options.facts;
  return buildHubBundle({
    source: { ...startingSource("Xenova/mobilebert-uncased-mnli", "zero-shot-classification", known), ...source },
    name: options.name ?? "Topic sorter",
    app: options.app,
    runtime: await hubRuntimeFromDisk(),
    facts: known,
    weights: options.weights,
    strings: options.strings,
  });
}

const manifestOf = (bundle: HubBundle) => JSON.parse(decodeText(bundle.files.find((f) => f.path === "hub.json")!)) as HubManifest;

describe("the files of a Hugging Face model's bundle", () => {
  it("is a page, its description, the manifest, the page's script and the worker, and a README", async () => {
    const bundle = await build();
    expect(isHubBundle(bundle)).toBe(true);
    expect(bundle.files.map((f) => f.path)).toEqual(["hub.json", "README.md", "app.json", "index.html", "runtime/dlway-hub-worker.js", "runtime/dlway-hub.js"].sort((a, b) => (a === "hub.json" ? -1 : b === "hub.json" ? 1 : a < b ? -1 : 1)));
    const html = decodeText(bundle.files.find((f) => f.path === "index.html")!);
    expect(html).toContain('<script src="runtime/dlway-hub.js"></script>');
    expect(html).toContain("DLWAYHub.mountHub(document.getElementById('app'));");
    expect(html).not.toContain("tf.min.js");
  });

  it("names every file but the manifest by its hash and size, in the manifest", async () => {
    const bundle = await build();
    const manifest = manifestOf(bundle);
    expect(manifest.kind).toBe("dlway-hub-bundle");
    expect(manifest.files.map((f) => f.path)).toEqual(bundle.files.filter((f) => f.path !== "hub.json").map((f) => f.path));
    for (const entry of manifest.files) {
      const real = bundle.files.find((f) => f.path === entry.path)!;
      expect(entry.size).toBe(real.bytes.length);
      expect(entry.hash).toBe(await sha256(real.bytes));
    }
    expect(bundle.hash).toBe(await sha256(bundle.files.find((f) => f.path === "hub.json")!.bytes));
  });

  it("is the same bytes for the same inputs, and different bytes when the model's settings change", async () => {
    const a = await build();
    const b = await build();
    expect(b.hash).toBe(a.hash);
    expect((await build({ device: "wasm" })).hash).not.toBe(a.hash);
    expect((await build({}, { name: "Another name" })).hash).not.toBe(a.hash);
    expect((await build({ revision: "fedcba9876543210fedcba9876543210fedcba98" })).hash).not.toBe(a.hash);
  });

  it("pins the library the worker imports, and says what a first visit downloads", async () => {
    const manifest = manifestOf(await build());
    expect(manifest.runtime.library).toEqual({ name: "@huggingface/transformers", version: "4.2.0", url: TRANSFORMERS_URL });
    // The starting precision on the processor is 8-bit: that file, and the small ones beside it.
    expect(manifest.download.bytes).toBe(25_000_000 + 700000 + 900 + 300);
    expect(manifest.model).toEqual({ license: "mit", gated: false, pipelineTag: "zero-shot-classification" });
  });

  it("builds without the Hub having been asked, and says the size is unknown", async () => {
    const bundle = await build({}, { facts: null });
    expect(manifestOf(bundle).download.bytes).toBeNull();
    expect(bundle.app.card.license).toBe("");
  });

  it("starts the page from the task, and keeps what the person changed", async () => {
    const plain = await build();
    expect(plain.app.page.title).toBe("Topic sorter");
    expect(plain.app.page.tagline).toMatch(/labels/);
    expect(plain.app.card.license).toBe("mit");
    expect(plain.app.blocks.some((b) => b.id === "batch")).toBe(false);
    expect(plain.app.examples.length).toBeGreaterThan(0);
    const edited = await build({}, { app: { page: { title: "Sort my posts", tagline: "Hello" }, look: { accent: "#ff0000" } } });
    expect(edited.app.page.title).toBe("Sort my posts");
    expect(edited.app.look.accent).toBe("#ff0000");
    expect(edited.app.examples.length).toBe(plain.app.examples.length);
  });

  it("writes a model's or a page's name as text and never as markup", async () => {
    const evil = '"></title><script>alert(1)</' + 'script><"';
    const bundle = await build({}, { name: evil, app: { page: { title: evil } } });
    const html = decodeText(bundle.files.find((f) => f.path === "index.html")!);
    expect(html).not.toContain(evil);
    expect(html.split("</title>").length - 1).toBe(1);
    expect(html.split("</" + "script>").length - 1).toBe(2);
    const single = singleFileHubHtml(bundle);
    expect(single).not.toContain(evil);
  });

  it("carries the person's wording for the words only this page has", async () => {
    const manifest = manifestOf(await build({}, { strings: { chooseAudio: "Elige un archivo", unknownKey: "x", record: "  " } }));
    expect(manifest.strings.chooseAudio).toBe("Elige un archivo");
    expect(manifest.strings.record).toBe(HUB_STRINGS.record);
    expect("unknownKey" in manifest.strings).toBe(false);
    expect(resolveHubStrings(null)).toEqual(HUB_STRINGS);
  });

  it("makes a page that works offline and can be installed, without keeping the model's files in the service worker", async () => {
    const weights: BundleFile[] = [{ path: "model/Xenova/mobilebert-uncased-mnli/config.json", bytes: new TextEncoder().encode("{}"), contentType: "application/json" }];
    const bundle = await build({ weights: "bundle" }, { app: { offline: true }, weights });
    const sw = decodeText(bundle.files.find((f) => f.path === "sw.js")!);
    expect(sw).toContain(TRANSFORMERS_URL);
    expect(sw).toContain("runtime/dlway-hub-worker.js");
    expect(sw).not.toContain("model/Xenova");
    expect(bundle.files.map((f) => f.path)).toEqual(expect.arrayContaining(["manifest.webmanifest", "icon.svg"]));
    expect(decodeText(bundle.files.find((f) => f.path === "index.html")!)).toContain("serviceWorker.register");
  });

  it("carries a copy of the weights at the paths the library reads them from", async () => {
    const weights: BundleFile[] = [
      { path: "model/Xenova/mobilebert-uncased-mnli/config.json", bytes: new Uint8Array([123, 125]), contentType: "application/json" },
      { path: "model/Xenova/mobilebert-uncased-mnli/onnx/model_quantized.onnx", bytes: new Uint8Array(1000), contentType: "application/octet-stream" },
    ];
    const bundle = await build({ weights: "bundle" }, { weights });
    expect(bundle.files.filter((f) => f.path.startsWith("model/")).map((f) => f.path)).toEqual(weights.map((w) => w.path));
    expect(manifestOf(bundle).download.bytes).toBe(1002);
    expect(decodeText(bundle.files.find((f) => f.path === "README.md")!)).toMatch(/part of this folder \(model\/\)/);
  });
});

describe("the sources a deployment is made from", () => {
  it("is read whole from anything: a missing or wrong field is the default, and without a model and a task there is no source", () => {
    expect(readHubSource(null)).toBeNull();
    expect(readHubSource({ modelId: "a/b" })).toBeNull();
    expect(readHubSource({ modelId: "a/b", task: "nonsense" })).toBeNull();
    const source = readHubSource({ modelId: " a/b ", task: "translation", device: "gpu", dtype: { cpu: "q8", gpu: "nonsense" }, revision: "not a commit", weights: "bundle", options: { max_new_tokens: 99999, src_lang: 5, tgt_lang: "fra_Latn", extra: 1 } })!;
    expect(source).toMatchObject({ modelId: "a/b", device: "auto", dtype: { cpu: "q8", gpu: "fp32" }, revision: null, weights: "bundle" });
    // A number is held to its range, a field of the wrong type is the default, and a field the task does not have is dropped.
    expect(source.options).toEqual({ src_lang: "", tgt_lang: "fra_Latn", max_new_tokens: 1024 });
  });

  it("starts English into French for a model that translates between many, and a conversation for a model made to follow instructions", () => {
    const nllb = startingSource("Xenova/nllb-200-distilled-600M", "translation", null);
    expect(nllb.options).toMatchObject({ src_lang: "eng_Latn", tgt_lang: "fra_Latn" });
    expect(startingSource("Xenova/opus-mt-en-fr", "translation", null).options).toMatchObject({ src_lang: "", tgt_lang: "" });
    expect(startingSource("onnx-community/SmolLM2-135M-Instruct", "text-generation", null).options.mode).toBe("chat");
    expect(startingSource("Xenova/gpt2", "text-generation", null).options.mode).toBe("complete");
  });
});

describe("the checks on a Hugging Face model's bundle", () => {
  const check = async (patch: Record<string, unknown> | null, source: Partial<HubSource> = {}, license?: string) => {
    const known = patch === null ? null : facts(patch);
    const bundle = await build(source, { facts: known });
    return runHubChecks({ source: bundle.manifest.hub, facts: known, factsError: known ? null : "The Hub could not be reached.", bundle, license });
  };
  const status = (report: Awaited<ReturnType<typeof check>>, id: string) => report.results.find((r) => r.id === id)?.status;

  it("passes for a public model that transformers.js can run, with its licence stated", async () => {
    const report = await check({});
    expect(report.ok).toBe(true);
    expect(report.results.map((r) => [r.id, r.status])).toEqual([
      ["model", "passed"],
      ["runs", "passed"],
      ["precision", "passed"],
      ["access", "passed"],
      ["licence", "passed"],
      ["size", "passed"],
      ["files", "passed"],
    ]);
  });

  it("stops a model transformers.js cannot run, a precision the repository lacks, and a model a visitor cannot download", async () => {
    const noOnnx = await check({ siblings: [file("config.json", 1), file("pytorch_model.bin", 5)] });
    expect(noOnnx.ok).toBe(false);
    expect(status(noOnnx, "runs")).toBe("failed");
    const lacking = await check({}, { dtype: { cpu: "q4", gpu: "fp32" } });
    expect(lacking.ok).toBe(false);
    expect(lacking.results.find((r) => r.id === "precision")?.message).toMatch(/no q4 files.*fp32, q8/);
    const gated = await check({ gated: "manual" });
    expect(gated.ok).toBe(false);
    expect(gated.results.find((r) => r.id === "access")?.message).toMatch(/gated.*cannot ask them/);
    expect((await check({ private: true })).ok).toBe(false);
  });

  it("warns, without stopping, when the Hub could not be asked, when the licence is missing or restricted, when the model is large, and when the task is not the Hub's", async () => {
    const unknown = await check(null);
    expect(unknown.ok).toBe(true);
    expect(status(unknown, "runs")).toBe("warning");
    expect(status(unknown, "precision")).toBe("skipped");
    expect(status(await check({ tags: ["transformers.js"] }), "licence")).toBe("warning");
    expect(status(await check({ tags: ["transformers.js", "license:cc-by-nc-4.0"] }), "licence")).toBe("warning");
    expect(status(await check({ siblings: [file("config.json", 1), file("onnx/model_quantized.onnx", 400 * 1024 * 1024)] }), "size")).toBe("warning");
    const other = await check({ pipeline_tag: "text-classification" });
    expect(other.ok).toBe(true);
    expect(other.results.find((r) => r.id === "model")?.message).toMatch(/lists .* for "text-classification"/);
    // The person may have corrected the licence on the page.
    expect(status(await check({ tags: ["transformers.js"] }, {}, "Apache-2.0"), "licence")).toBe("passed");
  });

  it("stops a copy of the weights that is not whole", async () => {
    const report = await check({}, { weights: "bundle" });
    expect(report.ok).toBe(false);
    expect(report.results.find((r) => r.id === "weights")?.message).toMatch(/not in the bundle yet/);
    const gated = await check({ gated: "auto" }, { weights: "bundle" });
    expect(gated.results.find((r) => r.id === "weights")?.message).toMatch(/gated/);
  });
});

describe("what a Hugging Face model's bundle is handed on as", () => {
  it("offers the folder, the one-file page and the three Python apps", () => {
    expect(HUB_TARGET_IDS).toEqual(["webApp", "singleFile", "streamlit", "gradio", "api"]);
  });

  it("hands the folder on as it is, and the page as one file that carries its script, its worker and its description", async () => {
    const bundle = await build();
    const folder = buildHubTarget("webApp", bundle);
    expect(folder.zipped).toBe(true);
    expect(folder.files.map((f) => f.path)).toEqual(bundle.files.map((f) => f.path));
    const single = buildHubTarget("singleFile", bundle);
    expect(single.zipped).toBe(false);
    expect(single.downloadName).toBe("Topic-sorter.html");
    const html = decodeText(single.files[0]);
    expect(html).toContain("DLWAYHub.mountHub(document.getElementById('app'), { files: files });");
    expect(html).toContain('"hub.json"');
    expect(html).toContain('"runtime/dlway-hub-worker.js"');
    expect(html.split("</" + "script>").length - 1).toBe(2);
  });

  it("makes the Python app of every task, the ones that ask for more than one thing included, with the page's settings in it, and refuses a target a Hugging Face model does not have", async () => {
    const text = await build({ task: "text-classification", modelId: "Xenova/distilbert-base-uncased-finetuned-sst-2-english" }, { facts: null });
    expect(hubTargetProblem("gradio", text)).toBeNull();
    const out = buildHubTarget("gradio", text);
    expect(out.files.some((f) => f.path === "hub_model.py")).toBe(true);
    expect(out.downloadName).toBe("Topic-sorter-gradio.zip");
    // A task that asks for the labels besides the text: the labels the page starts with are the app's.
    const zero = await build();
    expect(hubTargetProblem("streamlit", zero)).toBeNull();
    const asked = buildHubTarget("streamlit", zero);
    const model = new TextDecoder().decode(asked.files.find((f) => f.path === "hub_model.py")!.bytes);
    expect(model).toContain('TASK = "zero-shot-classification"');
    expect(model).toContain("EXTRA = {");
    expect(new TextDecoder().decode(asked.files.find((f) => f.path === "streamlit_app.py")!.bytes)).toContain('st.text_input("Labels"');
    expect(() => buildHubTarget("module", zero)).toThrow();
  });

  it("writes an iframe that asks for the microphone only when the page listens, and the camera only when it looks", async () => {
    const speech = await build({ task: "automatic-speech-recognition" });
    expect(hubIframeSnippet(speech, "https://x.hf.space")).toContain('allow="microphone"');
    const picture = await build({ task: "object-detection" });
    expect(hubIframeSnippet(picture, "https://x.hf.space")).toContain('allow="camera"');
    expect(hubIframeSnippet(await build(), "https://x.hf.space")).not.toContain("allow=");
    expect(hubIframeSnippet(speech, "https://x.hf.space")).toContain('src="https://x.hf.space/"');
  });
});

describe("what is worth knowing before a Hugging Face model's page goes public", () => {
  it("warns of what looks like personal data in an example", async () => {
    const bundle = await build({}, { app: { examples: [{ label: "Mine", values: { text: "Write to jane.doe@example.com about it" } }] } });
    const items = reviewHubBundle({ bundle, app: bundle.app, targets: ["webApp"] });
    expect(items.find((i) => i.id === "personal-data")?.message).toMatch(/example "Mine".*email address/);
  });

  it("says the page depends on the Hub, and at which commit", async () => {
    const bundle = await build();
    const item = reviewHubBundle({ bundle, app: bundle.app, targets: ["webApp"] }).find((i) => i.id === "hub-weights")!;
    expect(item.message).toContain("commit 0123456");
    expect(item.message).toMatch(/deletes it, the page stops working/);
    const copied = await build({ weights: "bundle" }, { weights: [] });
    expect(reviewHubBundle({ bundle: copied, app: copied.app, targets: ["singleFile"] }).map((i) => i.id)).toContain("hub-single-file");
    expect(reviewHubBundle({ bundle: copied, app: copied.app, targets: ["webApp"] }).map((i) => i.id)).not.toContain("hub-weights");
  });

  it("asks for a licence and for the limits when the page has none", async () => {
    const bundle = await build({}, { facts: null });
    const ids = reviewHubBundle({ bundle, app: bundle.app, targets: ["webApp"] }).map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(["no-licence", "no-limits"]));
  });
});
