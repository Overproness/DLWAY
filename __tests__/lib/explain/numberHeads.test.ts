// A head that predicts a number, explained by word and by region (M22): the effects are changes in the number.

import { describe, expect, it } from "vitest";
import { explainWords, shapWords } from "../../../lib/ml/explain/words";
import { explainRegions } from "../../../lib/ml/explain/regions";

// the number is 10 per "good" and −5 per "bad"
const score = async (texts: string[]) => texts.map((t) => [10 * (t.match(/good/g)?.length ?? 0) - 5 * (t.match(/bad/g)?.length ?? 0)]);

describe("a text head that predicts a number", () => {
  it("gives each word's change in the number", async () => {
    const result = await explainWords({ text: "good food bad service", classNames: [], output: "number", score });
    expect(result.output).toBe("number");
    expect(result.predicted).toBe("5");
    expect(result.prediction).toBe(5);
    expect(result.words.map((w) => w.effect)).toEqual([10, 0, -5, 0]);
  });

  it("shares the number between the words by SHAP, adding up to it", async () => {
    const result = await shapWords({ text: "good food bad service", classNames: [], output: "number", score });
    expect(result.base! + result.words.reduce((sum, w) => sum + w.effect, 0)).toBeCloseTo(5, 6);
    expect(result.words[0].effect).toBeCloseTo(10, 6);
  });
});

describe("a picture head that predicts a number", () => {
  it("gives each region's change in the number", async () => {
    // the number is 100, less 40 when the top-left patch is covered
    const result = await explainRegions({ classNames: [], output: "number", grid: 4, score: async (readings) => readings.map((r) => [r && r.row === 0 && r.col === 0 ? 60 : 100]) });
    expect(result.predicted).toBe("100");
    expect(result.cells[0].effect).toBe(40);
    expect(result.cells.at(-1)!.effect).toBe(0);
  });
});
