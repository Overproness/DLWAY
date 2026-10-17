// The app description and the small pieces the page is drawn with: what a description may say, what a starting page is made of, the
// markdown and CSV the page reads, and how an answer is shown under the page's settings.

import { JSDOM } from "jsdom";
import * as tf from "@tensorflow/tfjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultAppSpec, starterExamples } from "@/lib/deploy/app/defaults";
import { APP_FORMAT_VERSION, BLOCK_ORDER, DEFAULT_STRINGS, blockShown, fillString, resolveAppSpec, safeImageUrl, safeLinkUrl } from "@/lib/deploy/app/spec";
import { parseCsv, toCsv } from "@/lib/deploy/runtime/csv";
import type { OutputResult } from "@/lib/deploy/runtime/decode";
import { memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import { matchColumns, scoreCsv } from "@/lib/deploy/runtime/batch";
import { renderMarkdown } from "@/lib/deploy/runtime/markdown";
import { shownResult } from "@/lib/deploy/runtime/results";
import { sliderStep, controlFor } from "@/lib/deploy/runtime/controls";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import type { ModelSignature, SignatureField, SignatureOutput } from "@/lib/deploy/signature/types";
import { builtBundle } from "./helpers";

const tabular = (fields: Partial<SignatureField>[]): ModelSignature => ({
  version: 1,
  input: { kind: "tabular", fields: fields.map((f, i) => ({ name: `f${i}`, label: `F${i}`, type: "number", required: true, ...f })) },
  outputs: [{ kind: "binary", name: "out", labels: ["no", "yes"], threshold: 0.5 }],
});

describe("the starting page for a signature", () => {
  it("shows every block a model needs and none it does not, and is complete", () => {
    const spec = defaultAppSpec(tabular([{ min: 0, max: 10, default: 5, type: "integer" }]), "churn");
    expect(spec.formatVersion).toBe(APP_FORMAT_VERSION);
    expect(spec.blocks.map((b) => b.id)).toEqual(BLOCK_ORDER);
    expect(blockShown(spec, "inputs")).toBe(true);
    expect(blockShown(spec, "results")).toBe(true);
    expect(blockShown(spec, "examples")).toBe(true);
    // Batch scoring, a description and a disclaimer are the person's to switch on.
    expect(blockShown(spec, "batch")).toBe(false);
    expect(blockShown(spec, "description")).toBe(false);
    expect(blockShown(spec, "disclaimer")).toBe(false);
    expect(spec.page.title).toBe("churn");
    expect(spec.page.tagline).toMatch(/Enter the values below/);
    expect(spec.strings).toEqual(DEFAULT_STRINGS);
  });

  it("words the tagline for what the model takes and gives", () => {
    const text = defaultAppSpec({ version: 1, input: { kind: "text", maxLength: 8, tokenizer: { scheme: "hashing-v1", vocabSize: 10 } }, outputs: [{ kind: "classes", name: "c", labels: ["a", "b", "c"], form: "softmax", topK: 3 }] }, "t");
    expect(text.page.tagline).toBe("Enter some text to see which class it belongs to.");
    const picture = defaultAppSpec({ version: 1, input: { kind: "image", height: 8, width: 8, channels: 3, fit: "stretch", scale: "0..1" }, outputs: [{ kind: "number", name: "age", decimals: 1 }] }, "p");
    expect(picture.page.tagline).toBe("Add a picture to see the age.");
    expect(blockShown(picture, "examples")).toBe(false);
  });

  it("offers made-up examples from the ranges, and none for a model with no table", () => {
    const examples = starterExamples(tabular([{ min: 0, max: 10, default: 4, type: "integer" }, { min: 1, max: 3, default: 2 }]));
    expect(examples.map((e) => e.label)).toEqual(["Typical values", "Low end", "High end"]);
    expect(examples[0].values).toEqual({ f0: 4, f1: 2 });
    expect(examples[1].values).toEqual({ f0: 0, f1: 1 });
    expect(examples[2].values).toEqual({ f0: 10, f1: 3 });
    expect(starterExamples({ version: 1, input: { kind: "tensor", shape: [3], dtype: "float32" }, outputs: [] })).toEqual([]);
  });
});

describe("reading an app description", () => {
  const base = defaultAppSpec(tabular([{ min: 0, max: 10, default: 5 }]), "m");

  it("takes what is said and fills in what is not", () => {
    const spec = resolveAppSpec({ page: { title: "Customer churn", tagline: "Will they stay?" }, look: { accent: "#FF0000", theme: "dark", radius: "round" } }, base);
    expect(spec.page.title).toBe("Customer churn");
    expect(spec.page.tagline).toBe("Will they stay?");
    expect(spec.page.language).toBe("en");
    expect(spec.look).toMatchObject({ accent: "#ff0000", theme: "dark", radius: "round", customCss: "" });
    expect(spec.strings.run).toBe("Run");
  });

  it("reads anything as a complete description, and never throws", () => {
    for (const raw of [undefined, null, 5, "text", [], { page: 3, look: [], blocks: "x", strings: null }]) expect(resolveAppSpec(raw, base)).toEqual(base);
  });

  it("refuses a colour, an address or a size that is not what it should be", () => {
    const spec = resolveAppSpec({ look: { accent: "red; background:url(x)" }, page: { logo: "javascript:alert(1)", socialImage: "http://x/y.png", language: "<b>" } }, base);
    expect(spec.look.accent).toBe(base.look.accent);
    expect(spec.page.logo).toBe("");
    expect(spec.page.socialImage).toBe("");
    expect(spec.page.language).toBe("en");
    expect(safeImageUrl("https://x.example/a.png")).toBe("https://x.example/a.png");
    expect(safeImageUrl("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
    expect(safeImageUrl("logo.png")).toBe("logo.png");
    expect(safeImageUrl("//evil.example/x.png")).toBe("");
    expect(safeImageUrl("data:text/html,x")).toBe("");
    expect(safeLinkUrl("https://x.example")).toBe("https://x.example");
    expect(safeLinkUrl("mailto:a@b.co")).toBe("mailto:a@b.co");
    expect(safeLinkUrl("javascript:alert(1)")).toBeNull();
  });

  it("keeps the order of the blocks it names, adds those it leaves out, and never lets inputs or results go", () => {
    const spec = resolveAppSpec({ blocks: [{ id: "results", enabled: false }, { id: "inputs", enabled: true }, { id: "details", enabled: false }, { id: "nonsense" }, { id: "details", enabled: true }] }, base);
    expect(spec.blocks.map((b) => b.id).slice(0, 3)).toEqual(["results", "inputs", "details"]);
    expect(spec.blocks.map((b) => b.id).sort()).toEqual([...BLOCK_ORDER].sort());
    expect(blockShown(spec, "results")).toBe(true);
    expect(blockShown(spec, "details")).toBe(false);
  });

  it("clamps the numbers, and drops examples that hold nothing", () => {
    const spec = resolveAppSpec({ results: { out: { topK: 500, threshold: 4, decimals: -2, unit: "x".repeat(50) } }, lowConfidence: { below: 9 }, examples: [{ label: "ok", values: { a: 1, b: { no: 1 } } }, { label: "empty" }, { values: { a: 1 } }, { label: "text", text: "hi" }] }, base);
    expect(spec.results.out).toEqual({ topK: 50, threshold: 1, decimals: 0, unit: "x".repeat(24) });
    expect(spec.lowConfidence.below).toBe(1);
    expect(spec.examples).toEqual([{ label: "ok", values: { a: 1 } }, { label: "text", text: "hi" }]);
  });

  it("rewords a string, and ignores one it does not know or that is blank", () => {
    const spec = resolveAppSpec({ strings: { run: "Calcular", privacy: "  ", nonsense: "x" } }, base);
    expect(spec.strings.run).toBe("Calcular");
    expect(spec.strings.privacy).toBe(DEFAULT_STRINGS.privacy);
    expect("nonsense" in spec.strings).toBe(false);
    expect(fillString("{percent} sure", { percent: "71.3%" })).toBe("71.3% sure");
    expect(fillString("{missing} stays", {})).toBe("{missing} stays");
  });
});

describe("the CSV the page reads and writes", () => {
  it("reads quotes, doubled quotes, commas and line breaks inside them, and either line ending", () => {
    expect(parseCsv('a,b\r\n1,"x, ""y"""\n"line\nbreak",3\n')).toEqual([["a", "b"], ["1", 'x, "y"'], ["line\nbreak", "3"]]);
    expect(parseCsv("﻿a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("a\n\n\n1")).toEqual([["a"], ["1"]]);
  });

  it("writes what it reads, and writes a formula as text", () => {
    const rows = [["name", "note"], ["a", 'say "hi", ok'], ["=SUM(A1)", -3]];
    expect(parseCsv(toCsv(rows).replace(/\r\n/g, "\n"))).toEqual([["name", "note"], ["a", 'say "hi", ok'], ["'=SUM(A1)", "-3"]]);
  });
});

describe("markdown in the page", () => {
  let dom: JSDOM;
  const had = { document: (globalThis as { document?: unknown }).document };
  beforeAll(() => {
    dom = new JSDOM("<!DOCTYPE html><body></body>");
    (globalThis as { document?: unknown }).document = dom.window.document;
  });
  afterAll(() => {
    (globalThis as { document?: unknown }).document = had.document;
  });
  const html = (markdown: string) => {
    const box = dom.window.document.createElement("div");
    box.append(renderMarkdown(markdown));
    return box.innerHTML;
  };

  it("draws paragraphs, headings, lists and inline marks", () => {
    expect(html("# Title\n\nSome **bold**, *italic* and `code`.\n\n- one\n- two\n\n1. first\n2. second")).toBe(
      "<h2>Title</h2><p>Some <strong>bold</strong>, <em>italic</em> and <code>code</code>.</p><ul><li>one</li><li>two</li></ul><ol><li>first</li><li>second</li></ol>",
    );
  });

  it("links only to web and mail addresses, and opens them safely", () => {
    expect(html("[site](https://x.example)")).toBe('<p><a href="https://x.example" target="_blank" rel="noopener noreferrer">site</a></p>');
    expect(html("[bad](javascript:alert(1))")).not.toContain("<a");
  });

  it("never reads text as markup", () => {
    const out = html('<img src=x onerror="alert(1)"> and <script>alert(1)</script> **<b>x</b>**');
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<script");
    expect(out).toContain("&lt;img");
  });
});

describe("showing an answer under the page's settings", () => {
  const binary: OutputResult = { kind: "binary", name: "churn", label: "yes", confidence: 0.6, probability: 0.6, top: [], scores: { no: 0.4, yes: 0.6 } };
  const output: SignatureOutput = { kind: "binary", name: "churn", labels: ["no", "yes"], threshold: 0.5 };

  it("moves a binary model's decision with the threshold the page sets", () => {
    expect(shownResult(binary, output, undefined)).toMatchObject({ label: "yes", confidence: 0.6 });
    const strict = shownResult(binary, output, { threshold: 0.7 });
    expect(strict).toMatchObject({ kind: "classes", label: "no" });
    expect(strict.kind === "classes" && strict.confidence).toBeCloseTo(0.4);
    // The bars keep showing the model's own probabilities, most likely first; only the headline follows the threshold.
    expect(strict.kind === "classes" && strict.top.map((t) => t.label)).toEqual(["yes", "no"]);
  });

  it("does not depend on the order a browser gives keys that look like whole numbers", () => {
    const labels: [string, string] = ["10", "2"];
    const result: OutputResult = { kind: "binary", name: "n", label: "2", confidence: 0.9, probability: 0.9, top: [], scores: { "2": 0.9, "10": 0.1 } };
    expect(shownResult(result, { kind: "binary", name: "n", labels, threshold: 0.5 }, undefined)).toMatchObject({ label: "2", confidence: 0.9 });
  });

  it("lists as many classes as the page says, most likely first", () => {
    const classes: OutputResult = { kind: "classes", name: "c", label: "b", confidence: 0.5, top: [], scores: { a: 0.2, b: 0.5, c: 0.3 } };
    const out: SignatureOutput = { kind: "classes", name: "c", labels: ["a", "b", "c"], form: "softmax", topK: 3 };
    expect(shownResult(classes, out, { topK: 2 })).toMatchObject({ top: [{ label: "b" }, { label: "c" }] });
    expect(shownResult(classes, out, undefined)).toMatchObject({ top: [{ label: "b" }, { label: "c" }, { label: "a" }] });
  });

  it("writes a number with the decimals and the unit the page sets, over the signature's", () => {
    const number: OutputResult = { kind: "number", name: "price", value: 12.3456 };
    const out: SignatureOutput = { kind: "number", name: "price", decimals: 2, unit: "EUR" };
    expect(shownResult(number, out, undefined)).toEqual({ kind: "number", name: "price", text: "12.35 EUR" });
    expect(shownResult(number, out, { decimals: 0, unit: "k" })).toEqual({ kind: "number", name: "price", text: "12 k" });
  });
});

describe("the control a field gets", () => {
  const field = (f: Partial<SignatureField>): SignatureField => ({ name: "f", label: "F", type: "number", required: true, ...f });

  it("picks by the field's type, and honours a choice that fits it", () => {
    expect(controlFor(field({}), "auto")).toBe("number");
    expect(controlFor(field({ type: "boolean" }), "auto")).toBe("switch");
    expect(controlFor(field({ type: "category", options: ["a", "b"] }), "auto")).toBe("select");
    expect(controlFor(field({ min: 0, max: 10 }), "slider")).toBe("slider");
  });

  it("falls back when the choice cannot work: a slider needs a range, a drop-down needs choices", () => {
    expect(controlFor(field({}), "slider")).toBe("number");
    expect(controlFor(field({ min: 5, max: 5 }), "slider")).toBe("number");
    expect(controlFor(field({}), "select")).toBe("number");
    expect(controlFor(field({ type: "category" }), "switch")).toBe("number");
  });

  it("steps a slider by whole numbers for a whole-number field, and by a round number otherwise", () => {
    expect(sliderStep(field({ type: "integer", min: 0, max: 1000 }))).toBe(1);
    expect(sliderStep(field({ min: 0, max: 1 }))).toBe(0.01);
    expect(sliderStep(field({ min: 0, max: 500 }))).toBe(5);
    expect(sliderStep(field({ min: 18.25, max: 118.75 }))).toBe(1);
  });
});

describe("scoring a CSV", () => {
  async function loaded() {
    const { bundle } = await builtBundle("softmax");
    return loadModel({ tf, source: memorySource(asMemoryFiles(bundle.files)) });
  }

  it("matches columns by name or label, and a field with a starting value may be left out", async () => {
    const model = await loaded();
    const fields = model.signature.input.kind === "tabular" ? model.signature.input.fields : [];
    expect(matchColumns(["X", " y "], fields)).toMatchObject({ missing: [] });
    expect(matchColumns(["x"], fields).columns.size).toBe(1);
    const noDefault = fields.map((f) => ({ ...f, default: undefined }));
    expect(matchColumns(["x"], noDefault).missing).toEqual(["y"]);
    model.dispose();
  });

  it("answers every row, keeps the file's own columns, and says which rows it could not score", async () => {
    const model = await loaded();
    const scored = await scoreCsv(model, "id,x,y\na,0.1,0.8\nb,0.9,0.2\nc,0.5,oops\n");
    expect(scored.header.slice(0, 4)).toEqual(["id", "x", "y", "prediction"]);
    expect(scored.header.at(-1)).toBe("error");
    expect(scored.rows).toHaveLength(3);
    expect(scored.failed).toBe(1);
    for (const row of scored.rows) expect(row).toHaveLength(scored.header.length);
    expect(["low", "mid", "high"]).toContain(scored.rows[0][3]);
    expect(scored.rows[2][3]).toBe("");
    expect(String(scored.rows[2].at(-1))).toMatch(/must be a number/);
    expect(scored.rows[0].at(-1)).toBe("");
    model.dispose();
  });

  it("names the column that is missing, and refuses a file with no rows", async () => {
    const { bundle } = await builtBundle("binary");
    const artifactModel = await loadModel({ tf, source: memorySource(asMemoryFiles(bundle.files)) });
    const input = artifactModel.signature.input;
    if (input.kind === "tabular") for (const f of input.fields) delete f.default;
    await expect(scoreCsv(artifactModel, "x\n1\n")).rejects.toThrow("The file has no column for: y.");
    await expect(scoreCsv(artifactModel, "x,y\n")).rejects.toThrow("The file has no rows to score.");
    artifactModel.dispose();
  });

  it("scores a row that comes first as a failure without shifting the answers of the rows after it", async () => {
    const model = await loaded();
    const scored = await scoreCsv(model, "x,y\n0.5,bad\n0.9,0.2\n");
    expect(scored.rows[0].slice(2, -1).every((cell) => cell === "")).toBe(true);
    expect(scored.rows[1][2]).not.toBe("");
    for (const row of scored.rows) expect(row).toHaveLength(scored.header.length);
    model.dispose();
  });
});
