// The exported pages, run for real in a DOM. What matters here is what the page does when it is opened, which a string
// comparison of its source cannot show: a feature name is text and never markup, a binary model's answer carries its
// class names, and the files the page loads are pinned to the versions this app tests with.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import type { ModelArtifactFile } from "@/lib/ml/modelArtifact";
import { classificationScores } from "@/lib/ml/decodeOutputs";
import {
  buildHubStandaloneHtml,
  buildTrainedStandaloneHtml,
  TFJS_PAGE_INTEGRITY,
  TFJS_PAGE_VERSION,
  TRANSFORMERS_JS_PAGE_VERSION,
} from "@/lib/ml/standaloneExport";
import { deployBlocker, HF_TASK_OPTIONS } from "@/lib/ml/huggingFacePipeline";

function artifact(overrides: Partial<ModelArtifactFile> = {}): ModelArtifactFile {
  return {
    formatVersion: 1,
    kind: "model",
    modelName: "m",
    savedAt: "2026-01-01T00:00:00.000Z",
    framework: "tfjs",
    modality: { input: "tabular", output: "classification" },
    inputShape: [2],
    featureNames: ["x", "y"],
    classNames: ["no", "yes"],
    topology: {},
    weightSpecs: [],
    weightDataBase64: "AAAA",
    ...overrides,
  } as ModelArtifactFile;
}

/** The page's inline script, without the artifact line's reliance on anything but itself. */
function pageScript(html: string): string {
  return html.split("<script>")[1].split("</" + "script>")[0];
}

/** Opens the page in a DOM with a stand-in for TF.js whose model answers `rows`, one per output. Returns the DOM and a way to
 *  run the model and read what the page showed. */
async function openPage(html: string, rows: number[][]) {
  const dom = new JSDOM(html.replace(/<script[^>]*src=[^>]*><\/script>/, ""), { runScripts: "outside-only" });
  const win = dom.window as unknown as Record<string, unknown> & { eval(code: string): unknown };
  const tensor = (row: number[]) => ({ data: async () => Float32Array.from(row), dispose() {} });
  win.tf = {
    io: { fromMemory: () => ({}) },
    loadLayersModel: async () => ({
      countParams: () => 12,
      predict: () => (rows.length === 1 ? tensor(rows[0]) : rows.map(tensor)),
    }),
    tensor2d: () => ({ dispose() {} }),
  };
  win.eval(pageScript(html));
  const output = () => dom.window.document.getElementById("output")!.textContent;
  const settle = async (done: () => boolean) => {
    for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 5));
  };
  await settle(() => /Model ready/.test(output() ?? ""));
  const run = async () => {
    dom.window.document.getElementById("run")!.click();
    await settle(() => !/Running/.test(output() ?? "") && output() !== "Model ready - 12 parameters.");
    return output();
  };
  return { dom, output, run };
}

describe("a trained model's page", () => {
  it("never reads a feature name as markup", async () => {
    const hostile = ['"><img src=x onerror=alert(1)>', "a<b>c", "</label><script>alert(2)</" + "script>"];
    const html = buildTrainedStandaloneHtml(artifact({ featureNames: hostile, inputShape: [3] }));
    expect(pageScript(html)).not.toContain("innerHTML");
    const { dom } = await openPage(html, [[0.5]]);
    const document = dom.window.document;
    expect(document.querySelectorAll("img")).toHaveLength(0);
    expect(document.querySelectorAll("#inputArea script")).toHaveLength(0);
    const fields = Array.from(document.querySelectorAll("[data-feature]"));
    expect(fields.map((f) => f.getAttribute("data-feature"))).toEqual(hostile);
    expect(Array.from(document.querySelectorAll("#inputArea label")).map((l) => l.textContent)).toEqual(hostile);
  });

  it("answers a binary model with its class names and the probability of each", async () => {
    const { run } = await openPage(buildTrainedStandaloneHtml(artifact()), [[0.25]]);
    expect(await run()).toBe("no: 75.0%\nyes: 25.0%");
  });

  it("answers a softmax model with ranked class names", async () => {
    const html = buildTrainedStandaloneHtml(artifact({ classNames: ["a", "b", "c"] }));
    const { run } = await openPage(html, [[0.1, 0.7, 0.2]]);
    expect(await run()).toBe("b: 70.0%\nc: 20.0%\na: 10.0%");
  });

  it("answers a model with several outputs, one block per output", async () => {
    const heads = [
      { name: "species", targetColumn: "species", taskType: "classification" as const, classNames: ["a", "b", "c"] },
      { name: "width", targetColumn: "sepal_width", taskType: "regression" as const },
      { name: "big", targetColumn: "big", taskType: "binary" as const, classNames: ["no", "yes"] },
    ];
    const html = buildTrainedStandaloneHtml(artifact({ modality: { input: "tabular", output: "unknown" }, classNames: undefined, heads }));
    const { run } = await openPage(html, [[0.1, 0.7, 0.2], [3.25], [0.25]]);
    expect(await run()).toBe("species (species)\nb: 70.0%\nc: 20.0%\na: 10.0%\n\nwidth (sepal_width)\nPredicted value: 3.25\n\nbig (big)\nno: 75.0%\nyes: 25.0%");
  });
});

describe("the page's decoder and the playground's", () => {
  // The page carries its own copy of lib/ml/decodeOutputs.ts. Both must read every kind of row the same way.
  const pageDecoder = () => {
    const lines = buildTrainedStandaloneHtml(artifact()).split("\n");
    const source = (name: string) => {
      const start = lines.findIndex((l) => l.startsWith(`function ${name}(`));
      return lines.slice(start, lines.findIndex((l, i) => i > start && l === "}") + 1).join("\n");
    };
    return new Function(`${source("decodeScores")}\nreturn decodeScores;`)() as (data: number[], names?: string[]) => { label: string; score: number }[];
  };

  const rows: [string, number[], string[] | undefined][] = [
    ["softmax", [0.1, 0.7, 0.2], ["a", "b", "c"]],
    ["softmax without names", [0.1, 0.7, 0.2], undefined],
    ["a single probability with two names", [0.25], ["no", "yes"]],
    ["a single probability without names", [0.9], undefined],
    ["a single probability with the wrong number of names", [0.9], ["a", "b", "c"]],
    ["two scores with one name", [0.4, 0.6], ["only"]],
    ["a tie", [0.5, 0.5], ["a", "b"]],
  ];
  it.each(rows)("agrees on %s", (_label, row, names) => {
    const fromPage = pageDecoder()(row, names).map((r) => ({ label: r.label, score: Number(r.score.toFixed(6)) }));
    const fromStudio = classificationScores(row, names).map((r) => ({ label: r.label, score: Number(r.score.toFixed(6)) }));
    expect(fromPage).toEqual(fromStudio);
  });
});

describe("the files a page loads", () => {
  const installed = (pkg: string) => JSON.parse(readFileSync(join(process.cwd(), "node_modules", pkg, "package.json"), "utf8")) as { version: string };

  it("pins TF.js to the installed version, with the integrity hash of that exact file", () => {
    expect(TFJS_PAGE_VERSION).toBe(installed("@tensorflow/tfjs").version);
    const file = readFileSync(join(process.cwd(), "node_modules", "@tensorflow", "tfjs", "dist", "tf.min.js"));
    expect(TFJS_PAGE_INTEGRITY).toBe(`sha384-${createHash("sha384").update(file).digest("base64")}`);
    const html = buildTrainedStandaloneHtml(artifact());
    expect(html).toContain(`tfjs@${TFJS_PAGE_VERSION}/dist/tf.min.js" integrity="${TFJS_PAGE_INTEGRITY}" crossorigin="anonymous"`);
  });

  it("pins transformers.js to the installed version, never to whatever is latest", () => {
    expect(TRANSFORMERS_JS_PAGE_VERSION).toBe(installed("@huggingface/transformers").version);
    const html = buildHubStandaloneHtml({ modelId: "Xenova/distilbert-base-uncased-finetuned-sst-2-english", task: "text-classification" });
    expect(html).toContain(`@huggingface/transformers@${TRANSFORMERS_JS_PAGE_VERSION}";`);
    expect(html).not.toMatch(/@huggingface\/transformers"/);
  });
});

describe("a Hugging Face model's page", () => {
  it("escapes a model id wherever it appears in the page's markup and script", () => {
    const evil = '"></title><script>alert(1)</' + 'script><"';
    const html = buildHubStandaloneHtml({ modelId: evil, task: "text-classification" });
    expect(html).not.toContain(evil);
    // Only the page's own closing tags may appear: the module script, and nothing the id could add.
    expect(html.split("</" + "script>").length - 1).toBe(1);
    expect(html.split("</title>").length - 1).toBe(1);
    expect(pageScript(html.replace('<script type="module">', "<script>"))).toContain("pipeline(");
  });

  it("builds its input with DOM calls, and reports a model that cannot be loaded", () => {
    const html = buildHubStandaloneHtml({ modelId: "a/b", task: "image-classification" });
    expect(html).not.toContain("innerHTML");
    expect(html).toContain("accept: 'image/*'");
    expect(html).toContain("Could not load the model");
  });

  it("asks for audio with the audio picker", () => {
    expect(buildHubStandaloneHtml({ modelId: "a/b", task: "automatic-speech-recognition" })).toContain("accept: 'audio/*'");
  });
});

describe("tasks Deployment cannot run yet", () => {
  it("names the tasks that need more than one input, with the reason", () => {
    expect(deployBlocker("zero-shot-classification")).toContain("candidate labels");
    expect(deployBlocker("zero-shot-image-classification")).toContain("candidate labels");
    expect(deployBlocker("question-answering")).toContain("question and a passage");
    expect(deployBlocker("object-detection")).toContain("boxes");
  });

  it("leaves every task that takes one input open, and every blocked task is a listed task", () => {
    const listed = HF_TASK_OPTIONS.map((t) => t.value);
    for (const task of ["text-classification", "summarization", "translation", "text-generation", "image-classification", "image-to-text", "automatic-speech-recognition", "audio-classification", "fill-mask", "token-classification"]) {
      expect(listed).toContain(task);
      expect(deployBlocker(task)).toBeNull();
    }
    const blocked = listed.filter((task) => deployBlocker(task));
    expect(blocked.sort()).toEqual(["object-detection", "question-answering", "zero-shot-classification", "zero-shot-image-classification"]);
  });
});
