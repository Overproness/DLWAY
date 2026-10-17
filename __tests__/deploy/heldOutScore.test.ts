// The check that holds a bundle to its own evaluation: given rows it was not trained on, it scores about what the Evaluate step recorded. These tests give it a stand-in model whose answers are
// known, so that every way the two scores can differ (and every reason a score cannot be made) is checked on its own; the real model, real pipeline and real stores are in heldOutLineage.test.ts.

import { describe, expect, it } from "vitest";
import { scoreHeldOut, type HeldOutInput, type HeldOutRow } from "@/lib/deploy/heldOut/score";
import { evenSample } from "@/lib/deploy/heldOut/gather";
import type { OutputResult } from "@/lib/deploy/runtime/decode";
import type { FieldValues } from "@/lib/deploy/runtime/prep";
import type { ModelSignature } from "@/lib/deploy/signature/types";

const field = (name: string) => ({ name, label: name, type: "number" as const, required: true });

function signature(output: ModelSignature["outputs"][number]): ModelSignature {
  return { version: 1, input: { kind: "tabular", fields: [field("x")] }, outputs: [output] } as unknown as ModelSignature;
}
const classes = signature({ kind: "classes", name: "label", labels: ["no", "yes"], form: "softmax", topK: 2 });
const number = signature({ kind: "number", name: "price", decimals: 2 });

/** A model that says "yes" when x is 1 and "no" otherwise, except that it is wrong for the rows listed. */
function classifier(wrong: (x: number) => boolean, throwsFor?: (x: number) => boolean) {
  return {
    signature: classes,
    async predict(values: FieldValues): Promise<Record<string, OutputResult>> {
      const x = Number(values.x);
      if (throwsFor?.(x)) throw new Error("Enter a value for x.");
      const truth = x % 2 === 1 ? "yes" : "no";
      const label = wrong(x) ? (truth === "yes" ? "no" : "yes") : truth;
      return { label: { kind: "classes", name: "label", label, confidence: 0.9, top: [], scores: {} } };
    },
  };
}

const rowsOf = (n: number, extra: Partial<HeldOutRow> = {}): HeldOutRow[] => Array.from({ length: n }, (_, i) => ({ x: i, label: i % 2 === 1 ? "yes" : "no", ...extra }));
const input = (rows: HeldOutRow[], recorded: number, patch: Partial<HeldOutInput["sample"]> = {}, metric: "accuracy" | "r2" = "accuracy", target = "label"): HeldOutInput => ({
  sample: { rows, target, partition: "test", partitionRows: rows.length, form: "raw", ...patch },
  recorded: { metric, value: recorded, rows: rows.length, label: "Churn: test evaluation", partition: "test" },
});

describe("scoring a bundle on held-out rows", () => {
  it("passes when the bundle scores what the evaluation recorded, and says both numbers", async () => {
    // 1 row in 10 wrong: 90.0%.
    const outcome = await scoreHeldOut(classifier((x) => x % 10 === 0), input(rowsOf(200), 0.9));
    expect(outcome.status).toBe("passed");
    expect(outcome.scored).toBe(200);
    expect(outcome.value).toBeCloseTo(0.9, 10);
    expect(outcome.message).toMatch(/all 200 test rows, entered as the data's own values: accuracy 90\.0%, against 90\.0% recorded for "Churn: test evaluation" on 200 rows/);
  });

  it("warns, and points at the preparation, when the bundle scores far below the evaluation", async () => {
    // Every third row wrong: 66.7% against a recorded 90%.
    const outcome = await scoreHeldOut(classifier((x) => x % 3 === 0), input(rowsOf(300), 0.9));
    expect(outcome.status).toBe("warning");
    expect(outcome.message).toMatch(/accuracy 66\.7%, against 90\.0%/);
    expect(outcome.message).toMatch(/Lower by 23\.3 points, more than the 2\.0 points allowed/);
    expect(outcome.message).toMatch(/prepares what it is given differently/);
  });

  it("also warns when it scores far above (a model that has seen the rows it is held to)", async () => {
    const outcome = await scoreHeldOut(classifier(() => false), input(rowsOf(100), 0.7));
    expect(outcome.status).toBe("warning");
    expect(outcome.message).toMatch(/Higher by 30\.0 points/);
  });

  it("allows two points when every row is scored, and more when only a sample of a large set is (a sample is not the whole)", async () => {
    // Half the rows wrong, and a recorded score 2.5 points above: over every row of a small set, that is more than two points.
    const wrongOnEven = classifier((x) => x % 2 === 0);
    const all = await scoreHeldOut(wrongOnEven, input(rowsOf(200), 0.525));
    expect(all.status).toBe("warning");
    // The same gap in 1,000 rows out of 20,000: a sample's own noise (about 4.6 points at three standard errors) covers it.
    const sample = rowsOf(1000);
    const sampled = await scoreHeldOut(wrongOnEven, input(sample, 0.525, { partitionRows: 20_000 }));
    expect(sampled.status).toBe("passed");
    expect(sampled.message).toMatch(/1,000 of the 20,000 test rows/);
    // But not a gap of fifteen points.
    expect((await scoreHeldOut(wrongOnEven, input(sample, 0.65, { partitionRows: 20_000 }))).status).toBe("warning");
  });

  it("scores a number by R², in the data's own units", async () => {
    const model = {
      signature: number,
      async predict(values: FieldValues): Promise<Record<string, OutputResult>> {
        return { price: { kind: "number", name: "price", value: Number(values.x) * 2 + (Number(values.x) % 2 ? 20 : -20) } };
      },
    };
    const rows = Array.from({ length: 100 }, (_, i) => ({ x: i, price: i * 2 }));
    const outcome = await scoreHeldOut(model, input(rows, 0.88, {}, "r2", "price"));
    expect(outcome.status).toBe("passed");
    expect(outcome.message).toMatch(/R² 0\.880, against 0\.880/);
    const worse = await scoreHeldOut(model, input(rows, 0.5, {}, "r2", "price"));
    expect(worse.status).toBe("warning");
  });

  it("leaves out rows it cannot read, with the reason, and counts the rest", async () => {
    const rows = rowsOf(100);
    rows[3] = { ...rows[3], label: null };
    rows[4] = { ...rows[4], label: "maybe" };
    const outcome = await scoreHeldOut(classifier(() => false, (x) => x === 7 || x === 8), input(rows, 1));
    expect(outcome.status).toBe("passed");
    expect(outcome.scored).toBe(96);
    expect(outcome.message).toMatch(/Left out: 2 the page could not read \(Enter a value for x\); 1 with no label; 1 whose label is not one of the model's classes\./);
  });

  it("does not complete prepared numbers with a starting value: a row with a missing one is left out, as the evaluation left it", async () => {
    const rows = rowsOf(60).map((r, i) => (i < 10 ? { ...r, x: null } : r));
    const outcome = await scoreHeldOut(classifier(() => false), input(rows, 1, { form: "features" }));
    expect(outcome.scored).toBe(50);
    expect(outcome.message).toMatch(/as the numbers the model reads/);
    expect(outcome.message).toMatch(/10 the page could not read/);
  });

  it("is skipped, with the reason, for things it cannot compare", async () => {
    // Too few rows to say anything.
    expect((await scoreHeldOut(classifier(() => false), input(rowsOf(8), 1))).message).toMatch(/Only 8 of the 8 test rows could be scored, too few/);
    // The data's target is not the model's class names: the preparation changed it.
    const encoded = rowsOf(50).map((r) => ({ ...r, label: r.label === "yes" ? "1" : "0" }));
    expect((await scoreHeldOut(classifier(() => false), input(encoded, 1))).message).toMatch(/not the model's class names \(no, yes\).*the preparation changed the target/);
    // A recorded R² for a model whose output is a class.
    expect((await scoreHeldOut(classifier(() => false), input(rowsOf(50), 0.9, {}, "r2"))).message).toMatch(/recorded an R²/);
    // A constant target has no R².
    const constant = Array.from({ length: 40 }, (_, i) => ({ x: i, price: 5 }));
    const model = { signature: number, predict: async (): Promise<Record<string, OutputResult>> => ({ price: { kind: "number", name: "price", value: 5 } }) };
    expect((await scoreHeldOut(model, input(constant, 1, {}, "r2", "price"))).message).toMatch(/never changes/);
    // Not a table.
    const image = { signature: { version: 1, input: { kind: "image" }, outputs: [] } as unknown as ModelSignature, predict: async () => ({}) };
    expect((await scoreHeldOut(image, input(rowsOf(50), 1))).status).toBe("skipped");
  });
});

describe("a sample of a held-out set", () => {
  it("is spread over the whole set, is the same each time, and is the set itself when it is small", () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => i);
    const sample = evenSample(rows, 1000);
    expect(sample).toHaveLength(1000);
    expect(sample[0]).toBe(0);
    expect(sample[999]).toBe(9990);
    expect(evenSample(rows, 1000)).toEqual(sample);
    expect(new Set(sample).size).toBe(1000);
    expect(evenSample([1, 2, 3], 1000)).toEqual([1, 2, 3]);
  });
});
