// D6: a `seed` in the Training settings. It picks the rows held out for validation, in the browser's generated code, in the portable split and in the
// evaluation of a kept run, and it is the seed of an exported project's first run. Left unset, nothing changes.

import { describe, expect, it } from "vitest";
import { HOLD_OUT_HELPER, generateTFJSCode } from "@/components/studio/builder/tfCodeGenerator";
import { holdOutPositions } from "@/lib/portable/data/split";
import { DEFAULT_SEED, fromBuilderGraph } from "@/lib/portable/ir/fromBuilderGraph";
import { partitionDatasetRows } from "@/lib/ml/runEvaluation";
import { chain, classificationHead, tabular } from "./graphs";

type Row = Record<string, unknown>;
const browserHoldOut = new Function(`${HOLD_OUT_HELPER}; return __holdOut;`)() as (rows: Row[], column: string | null, fraction: number, seed?: number) => { train: Row[]; val: Row[] };
const rows: Row[] = Array.from({ length: 90 }, (_, i) => ({ id: i, label: ["a", "b", "c"][Math.floor(i / 30)] }));

describe("the seed of the hold-out", () => {
  it("is 42 when unset, as it always was", () => {
    expect([...holdOutPositions(rows, "label", 0.2)]).toEqual([...holdOutPositions(rows, "label", 0.2, 42)]);
    expect(browserHoldOut(rows, "label", 0.2).val.map((r) => r.id)).toEqual(browserHoldOut(rows, "label", 0.2, 42).val.map((r) => r.id));
  });

  it("holds out other rows for another seed, the same rows for the same seed, and the browser's helper agrees with the portable split", () => {
    const at = (seed?: number) => [...holdOutPositions(rows, "label", 0.2, seed)].sort((a, b) => a - b);
    expect(at(7)).not.toEqual(at());
    expect(at(7)).toEqual(at(7));
    for (const seed of [0, 1, 7, 1234, -5, 2 ** 31 - 1]) {
      const held = holdOutPositions(rows, "label", 0.2, seed);
      expect(rows.filter((_, i) => held.has(i)).map((r) => r.id)).toEqual(browserHoldOut(rows, "label", 0.2, seed).val.map((r) => r.id));
    }
  });

  it("calls the hold-out the way it always did when the seed is unset or 42, and puts the seed in the call when it is another (the run is seeded too: see builder/determinism)", () => {
    const graph = chain(["input", { shape: "4" }], ["dense", { units: 3 }], ["output", classificationHead()]);
    const dataset = { ...tabular(4, ["a", "b", "c", "a", "b", "c", "a", "b", "c", "a"]), name: "t" };
    const generate = (seed?: number) => generateTFJSCode(graph.nodes, graph.connections, dataset, { epochs: 2, ...(seed === undefined ? {} : { seed }) });
    expect(generate()).toContain('__holdOut(trainRows, "label", 0.2)');
    expect(generate()).not.toContain("seedRandom");
    expect(generate(42)).toContain('__holdOut(trainRows, "label", 0.2)');
    expect(generate(42)).toContain("dlway.seedRandom(42)");
    expect(generate(7)).toContain('__holdOut(trainRows, "label", 0.2, 7)');
    // runs of one group can share a split: the rows are drawn from the split seed, the weights from the run's own
    const shared = generateTFJSCode(graph.nodes, graph.connections, dataset, { epochs: 2, seed: 9, splitSeed: 7 });
    expect(shared).toContain('__holdOut(trainRows, "label", 0.2, 7)');
    expect(shared).toContain("dlway.seedRandom(9)");
  });

  it("scores a kept run on the rows its own seed held out", () => {
    const records = rows.map((r) => ({ ...r }));
    const plain = partitionDatasetRows(records, ["id", "label"], "label");
    const seeded = partitionDatasetRows(records, ["id", "label"], "label", 7);
    expect(seeded.val).not.toEqual(plain.val);
    expect(seeded.val.length).toBe(plain.val.length);
    expect(seeded.val.slice().sort((a, b) => a - b)).toEqual([...holdOutPositions(records, "label", 0.2, 7)].sort((a, b) => a - b));
  });

  it("is the seed of an exported design's first run, and the default is the compiler's", () => {
    const graph = chain(["input", { shape: "3" }], ["dense", { units: 3, activation: "softmax" }], ["output", classificationHead()]);
    const dataset = tabular(3, ["a", "b", "c", "a", "b", "c"]);
    const compile = (training: Record<string, unknown>, seed?: number) => {
      const out = fromBuilderGraph({ graph, designId: "d", graphHash: `sha256:${"0".repeat(64)}`, dataset, training, seed });
      if (!out.ok) throw new Error(out.diagnostics.map((d) => d.message).join(" "));
      return out.ir.training.seed;
    };
    expect(compile({})).toBe(DEFAULT_SEED);
    expect(compile({ seed: 99 })).toBe(99);
    expect(compile({ seed: 99 }, 5)).toBe(5);
  });
});
