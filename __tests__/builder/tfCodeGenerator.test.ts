import { describe, it, expect } from "vitest";
import { generateTFJSCode } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection } from "../../components/studio/builder/BuilderCanvas";
import type { BoundDataset } from "../../components/studio/builder/tfCodeGenerator";

// A minimal Input -> Dense -> Output graph, matching the smallest real graph a user could build.
const nodes: BuilderNodeData[] = [
  { id: "in1", type: "input", x: 0, y: 0, config: { shape: 3 } },
  { id: "dense1", type: "dense", x: 0, y: 0, config: { units: 4, activation: "relu" } },
  { id: "out1", type: "output", x: 0, y: 0, config: { targetColumn: "label", taskType: "classification" } },
];
const connections: Connection[] = [
  { id: "c1", fromNode: "in1", fromPort: 0, toNode: "dense1", toPort: 0 },
  { id: "c2", fromNode: "dense1", fromPort: 0, toNode: "out1", toPort: 0 },
];

function makeDataset(headers: string[], rows: (string | number)[][]): BoundDataset {
  const records = rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]])));
  return { name: "test", headers, rows, records };
}

/** The generated code has top-level `await` (model.fit/evaluate/saveModel) — parsing it as the
 *  body of an async function catches real syntax errors (the exact class of bug a TS-scope
 *  variable accidentally leaking into a generated-code string produces) without needing a real
 *  tf.js/dlway runtime to actually execute it. */
function assertValidJs(code: string) {
  expect(() => new Function(`return (async () => {\n${code}\n})`)).not.toThrow();
}

describe("tfCodeGenerator.ts, split-column (train/val/test) handling", () => {
  it("with no split column, testRows/trainRows/valRows are still declared (always empty via __hasSplit), same established pattern as trainRows/valRows, generated code stays valid", () => {
    const dataset = makeDataset(
      ["f1", "f2", "f3", "label"],
      [[1, 2, 3, "a"], [4, 5, 6, "b"]],
    );
    const code = generateTFJSCode(nodes, connections, dataset);
    assertValidJs(code);
    expect(code).toContain('const __hasSplit = dataHeaders.includes("split");');
    expect(code).toContain("if (testRows.length) {"); // present but a no-op when __hasSplit is false
  });

  it("with a split column, generates a real testRows extraction and a held-out evaluate() call, valid JS", () => {
    const dataset = makeDataset(
      ["f1", "f2", "f3", "label", "split"],
      [
        [1, 2, 3, "a", "train"],
        [4, 5, 6, "b", "train"],
        [7, 8, 9, "a", "val"],
        [10, 11, 12, "b", "test"],
      ],
    );
    const code = generateTFJSCode(nodes, connections, dataset);
    assertValidJs(code);
    expect(code).toContain('let trainRows = __hasSplit ? hubData.filter((r) => String(r.split) === "train") : hubData;');
    expect(code).toContain('let valRows = __hasSplit ? hubData.filter((r) => String(r.split) === "val") : [];');
    expect(code).toContain('const testRows = __hasSplit ? hubData.filter((r) => String(r.split) === "test") : [];');
    expect(code).toContain("if (testRows.length) {");
    expect(code).toContain("await model.evaluate(testXs, testYs)");
    expect(code).toContain("Test evaluation");
    // "split" itself must never be treated as a real feature column.
    expect(code).toContain('const featureHeaders = ["f1","f2","f3"]'.replace(/,/g, ","));
  });

  it("a multi-output graph's test-evaluation block also parses as valid JS", () => {
    const multiNodes: BuilderNodeData[] = [
      { id: "in1", type: "input", x: 0, y: 0, config: { shape: 2 } },
      { id: "out1", type: "output", x: 0, y: 0, config: { name: "a", targetColumn: "labelA", taskType: "classification" } },
      { id: "out2", type: "output", x: 0, y: 0, config: { name: "b", targetColumn: "labelB", taskType: "classification" } },
    ];
    const multiConnections: Connection[] = [
      { id: "c1", fromNode: "in1", fromPort: 0, toNode: "out1", toPort: 0 },
      { id: "c2", fromNode: "in1", fromPort: 0, toNode: "out2", toPort: 0 },
    ];
    const dataset = makeDataset(
      ["f1", "f2", "labelA", "labelB", "split"],
      [
        [1, 2, "x", "p", "train"],
        [3, 4, "y", "q", "test"],
      ],
    );
    const code = generateTFJSCode(multiNodes, multiConnections, dataset);
    assertValidJs(code);
    expect(code).toContain("if (testRows.length) {");
    expect(code).toContain("model.evaluate(testXs,");
  });
});
