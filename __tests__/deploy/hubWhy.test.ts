// "Why?" on a Hugging Face page (M22 §3.6): words left out one at a time, or squares of the picture covered, and the model asked again.

import { describe, expect, it } from "vitest";
import { canExplainHub, explainHubAnswer } from "../../lib/deploy/hub/runtime/why";
import type { HubOutput } from "../../lib/deploy/hub/runtime/protocol";

const classes = (score: number): HubOutput => ({ kind: "classes", items: [{ label: "POSITIVE", score }, { label: "NEGATIVE", score: 1 - score }] });

describe("a text", () => {
  it("asks once per word left out and gives each word's change in the chance", async () => {
    const asked: string[] = [];
    const why = await explainHubAnswer({
      task: "text-classification",
      input: { text: "really good film" },
      label: "POSITIVE",
      score: 0.9,
      run: async (input) => {
        asked.push(input.text!);
        return classes(input.text!.includes("good") ? 0.9 : 0.2);
      },
    });
    expect(asked).toEqual(["good film", "really film", "really good"]);
    expect(why.kind === "words" && why.words.map((w) => [w.word, Number(w.effect.toFixed(2))])).toEqual([["really", 0], ["good", 0.7], ["film", 0]]);
    expect(why.readings).toBe(4);
  });
});

describe("a picture", () => {
  it("covers each square in turn", async () => {
    const pixels = { width: 12, height: 12, data: new Uint8ClampedArray(12 * 12 * 4).fill(0) };
    // the top-left square is white: covering it changes the average, and the model's answer
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) pixels.data.set([255, 255, 255, 255], (y * 12 + x) * 4);
    let n = 0;
    const why = await explainHubAnswer({
      task: "image-classification",
      input: { image: new Blob(["x"]) },
      label: "POSITIVE",
      score: 0.9,
      pixels: async () => pixels,
      asFile: async (covered) => new Blob([String((covered.data as Uint8ClampedArray)[0])]),
      run: async (input) => classes((n++, (await input.image!.text()) === "255" ? 0.9 : 0.4)),
    });
    expect(n).toBe(36);
    expect(why.kind === "picture" && why.effects[0]).toBeCloseTo(0.5);
    expect(why.kind === "picture" && why.effects.slice(1).every((e) => Math.abs(e) < 1e-9)).toBe(true);
  });
});

describe("what is explained", () => {
  it("is sorting a text or a picture into classes", () => {
    expect(canExplainHub("text-classification", classes(0.5))).toBe(true);
    expect(canExplainHub("summarization", { kind: "text", text: "a" })).toBe(false);
    expect(canExplainHub("audio-classification", classes(0.5))).toBe(false);
  });
});
