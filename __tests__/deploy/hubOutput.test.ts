// What each transformers.js pipeline answers, turned into the forms the page shows. The shapes are the ones the library documents for each pipeline (its own examples are
// the inputs here), and a shape the page does not know is an error that shows it, not a blank result.

import { describe, expect, it } from "vitest";
import { answerFrom, boxesFrom, clock, entitySpans, findPiece, generatedText, segments, toScores, transcriptFrom } from "@/lib/deploy/hub/runtime/output";
import { chooseDevice } from "@/lib/deploy/hub/runtime/device";

describe("classes", () => {
  it("reads a list of labels and scores, most likely first", () => {
    expect(toScores([{ label: "NEGATIVE", score: 0.1 }, { label: "POSITIVE", score: 0.9 }])).toEqual([{ label: "POSITIVE", score: 0.9 }, { label: "NEGATIVE", score: 0.1 }]);
  });

  it("reads a batch of one, and zero-shot's labels beside scores", () => {
    expect(toScores([[{ label: "a", score: 0.2 }, { label: "b", score: 0.8 }]])[0].label).toBe("b");
    expect(toScores({ sequence: "x", labels: ["mobile", "website", "billing"], scores: [0.55, 0.18, 0.13] })).toEqual([
      { label: "mobile", score: 0.55 },
      { label: "website", score: 0.18 },
      { label: "billing", score: 0.13 },
    ]);
  });

  it("reads fill-mask's tokens as the words that would go in the blank", () => {
    expect(toScores([{ score: 0.4, token: 3007, token_str: " capital", sequence: "Paris is the capital of France." }])).toEqual([{ label: "capital", score: 0.4 }]);
  });

  it("says what it was given when it is none of these", () => {
    expect(() => toScores({ nothing: true })).toThrow(/form the page does not know \(\{"nothing":true\}\)/);
    expect(toScores([])).toEqual([]);
  });
});

describe("entities", () => {
  const text = "My name is Sarah and I live in the United States of America.";

  it("uses the library's character offsets when it gives them", () => {
    const spans = entitySpans(text, [{ entity_group: "PER", score: 0.99, word: "Sarah", start: 11, end: 16 }]);
    expect(spans).toEqual([{ start: 11, end: 16, label: "PER", score: 0.99 }]);
    expect(text.slice(spans[0].start, spans[0].end)).toBe("Sarah");
  });

  it("finds the words in order when it gives none", () => {
    const spans = entitySpans(text, [
      { entity_group: "PER", score: 0.99, word: "Sarah" },
      { entity_group: "LOC", score: 0.98, word: "United States of America" },
    ]);
    expect(spans.map((s) => text.slice(s.start, s.end))).toEqual(["Sarah", "United States of America"]);
  });

  it("finds a lower-cased word in a text that is not, and a word piece without its marks", () => {
    expect(entitySpans("Paris is nice", [{ entity_group: "LOC", score: 1, word: "paris" }])[0]).toMatchObject({ start: 0, end: 5 });
    expect(entitySpans("Hugging Face", [{ entity_group: "ORG", score: 1, word: "▁Hugging Face" }])[0]).toMatchObject({ start: 0, end: 12 });
    expect(entitySpans("Washington", [{ entity_group: "LOC", score: 1, word: "Wash ##ington" }])[0]).toMatchObject({ start: 0, end: 10 });
  });

  it("reads per-token answers too, with their B- and I- marks taken off, and leaves out the outside", () => {
    const spans = entitySpans(text, [
      { entity: "B-PER", score: 0.9, word: "Sarah", index: 4 },
      { entity: "O", score: 0.9, word: "and", index: 5 },
    ]);
    expect(spans).toHaveLength(1);
    expect(spans[0].label).toBe("PER");
  });

  it("leaves out an entity it cannot place, rather than show it in the wrong place", () => {
    expect(entitySpans("Nothing here", [{ entity_group: "PER", score: 1, word: "Zorblax" }])).toEqual([]);
  });

  it("keeps the spans in order and never overlapping", () => {
    const spans = entitySpans("a b c", [
      { entity_group: "X", score: 1, word: "b", start: 2, end: 3 },
      { entity_group: "Y", score: 1, word: "a", start: 0, end: 1 },
      { entity_group: "Z", score: 1, word: "a b", start: 0, end: 3 },
    ]);
    // Y is first; Z starts inside it and is dropped; X starts after Y ends and is kept.
    expect(spans.map((s) => s.label)).toEqual(["Y", "X"]);
  });

  it("joins the pieces of one name that the library grouped apart, and keeps two names that are only next to each other", () => {
    const text = "Sarah works for Hugging Face in New York Boston";
    const spans = entitySpans(text, [
      { entity_group: "ORG", score: 0.9, word: "Hu" },
      { entity_group: "ORG", score: 0.8, word: "##gging Face" },
      { entity_group: "LOC", score: 1, word: "New York", start: 32, end: 40 },
      { entity_group: "LOC", score: 1, word: "Boston", start: 41, end: 47 },
    ]);
    expect(spans.map((s) => [s.label, text.slice(s.start, s.end), s.score])).toEqual([
      ["ORG", "Hugging Face", 0.8],
      ["LOC", "New York", 1],
      ["LOC", "Boston", 1],
    ]);
  });

  it("cuts the text into plain stretches and marked ones", () => {
    const parts = segments(text, [{ start: 11, end: 16, label: "PER", score: 1 }]);
    expect(parts.map((p) => p.text)).toEqual(["My name is ", "Sarah", " and I live in the United States of America."]);
    expect(parts.map((p) => !!p.span)).toEqual([false, true, false]);
    expect(parts.map((p) => p.text).join("")).toBe(text);
    expect(segments("abc", [])).toEqual([{ text: "abc" }]);
  });

  it("finds a piece of text whatever its case and spacing", () => {
    expect(findPiece("The  quick   brown fox", "quick brown", 0)).toEqual({ start: 5, end: 18 });
    expect(findPiece("a+b (c)", "a+b (c)", 0)).toEqual({ start: 0, end: 7 });
    expect(findPiece("abc", "x", 0)).toBeNull();
    expect(findPiece("abc", "", 0)).toBeNull();
  });
});

describe("a question's answer", () => {
  const context = "Jim Henson was a nice puppet.";

  it("says where in the passage it is", () => {
    expect(answerFrom(context, { answer: "a nice puppet", score: 0.57 })).toEqual({ kind: "answer", answer: "a nice puppet", score: 0.57, context, start: 15, end: 28 });
  });

  it("trusts the library's offsets when they point at the answer, and finds it otherwise", () => {
    expect(answerFrom(context, { answer: "a nice puppet", score: 1, start: 15, end: 28 })).toMatchObject({ start: 15, end: 28 });
    expect(answerFrom(context, { answer: "a nice puppet", score: 1, start: 0, end: 4 })).toMatchObject({ start: 15, end: 28 });
  });

  it("reports an answer that is not in the passage with no place", () => {
    expect(answerFrom(context, { answer: "Mars", score: 0.1 })).toMatchObject({ start: -1, end: -1 });
    expect(answerFrom(context, { answer: "", score: 0 }).answer).toBe("");
    expect(() => answerFrom(context, { nope: 1 })).toThrow(/does not know/);
  });
});

describe("text that was written", () => {
  it("reads the plain form and a chat's last message", () => {
    expect(generatedText([{ summary_text: " Short. " }], "summary_text")).toBe("Short.");
    expect(generatedText([{ translation_text: "Bonjour" }], "translation_text")).toBe("Bonjour");
    expect(generatedText([{ generated_text: "Once upon a time, there was a girl." }])).toBe("Once upon a time, there was a girl.");
    expect(generatedText([{ generated_text: [{ role: "user", content: "Hi" }, { role: "assistant", content: " Hello! " }] }])).toBe("Hello!");
    expect(() => generatedText([{ other: 1 }])).toThrow(/does not know/);
  });
});

describe("boxes", () => {
  it("keeps them as fractions of the picture, most sure first, inside it", () => {
    const boxes = boxesFrom([
      { score: 0.8, label: "remote", box: { xmin: 0.1, ymin: 0.2, xmax: 0.4, ymax: 0.3 } },
      { score: 0.99, label: "cat", box: { xmin: -0.1, ymin: 0.05, xmax: 1.2, ymax: 0.9 } },
    ]);
    expect(boxes.map((b) => b.label)).toEqual(["cat", "remote"]);
    expect(boxes[0].box).toEqual({ xmin: 0, ymin: 0.05, xmax: 1, ymax: 0.9 });
  });

  it("drops what is not a box", () => {
    expect(boxesFrom([{ label: "x", score: 1 }, { label: "y", score: 1, box: { xmin: "a" } }])).toEqual([]);
    expect(() => boxesFrom("no")).toThrow(/does not know/);
  });
});

describe("what was said", () => {
  it("reads the text and its timestamps", () => {
    const out = transcriptFrom({ text: " And so my fellow Americans. ", chunks: [{ timestamp: [0, 2.5], text: " And so" }, { timestamp: [2.5, null], text: " my fellow" }] });
    expect(out.text).toBe("And so my fellow Americans.");
    expect(out.chunks).toEqual([{ text: " And so", start: 0, end: 2.5 }, { text: " my fellow", start: 2.5, end: null }]);
    expect(transcriptFrom({ text: "" }).chunks).toEqual([]);
    expect(() => transcriptFrom({})).toThrow();
  });

  it("writes a time as minutes and seconds", () => {
    expect(clock(0)).toBe("0:00.0");
    expect(clock(8.25)).toBe("0:08.3");
    expect(clock(75)).toBe("1:15.0");
    expect(clock(null)).toBe("");
  });
});

describe("which back end a model runs on", () => {
  const gpu = { gpu: true, fp16: true };
  const none = { gpu: false, fp16: false };
  const dtype = { cpu: "q8", gpu: "fp32" };

  it("uses the processor when asked to, whatever the device has", () => {
    expect(chooseDevice({ task: "text-generation", device: "wasm", dtype }, gpu)).toEqual({ device: "wasm", dtype: "q8" });
  });

  it("uses the graphics chip for a model that writes text, and the processor for the rest, when left to decide", () => {
    expect(chooseDevice({ task: "text-generation", device: "auto", dtype }, gpu)).toEqual({ device: "webgpu", dtype: "fp32" });
    expect(chooseDevice({ task: "text-classification", device: "auto", dtype }, gpu)).toEqual({ device: "wasm", dtype: "q8" });
    expect(chooseDevice({ task: "text-generation", device: "auto", dtype }, none)).toEqual({ device: "wasm", dtype: "q8" });
  });

  it("tells a visitor whose device cannot do what was asked, and why", () => {
    const asked = chooseDevice({ task: "image-classification", device: "webgpu", dtype }, none);
    expect(asked).toMatchObject({ device: "wasm", dtype: "q8" });
    expect(asked.note).toMatch(/no WebGPU/);
    const half = chooseDevice({ task: "text-generation", device: "webgpu", dtype: { cpu: "q4", gpu: "q4f16" } }, { gpu: true, fp16: false });
    expect(half).toMatchObject({ device: "wasm", dtype: "q4" });
    expect(half.note).toMatch(/16-bit/);
    expect(chooseDevice({ task: "text-generation", device: "webgpu", dtype: { cpu: "q4", gpu: "q4f16" } }, gpu)).toEqual({ device: "webgpu", dtype: "q4f16" });
  });
});
