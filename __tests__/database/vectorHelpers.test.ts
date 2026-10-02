import { describe, it, expect } from "vitest";
import {
  chromaGetToRows,
  pineconeFetchToRows,
  qdrantPointsToRows,
  vectorRowsToTable,
} from "../../lib/database/adapters/vectorHelpers";

describe("qdrantPointsToRows", () => {
  it("normalizes points with payload and vector", () => {
    const rows = qdrantPointsToRows([
      { id: "a1", payload: { label: "cat" }, vector: [0.1, 0.2] },
      { id: 2, payload: {} },
    ]);
    expect(rows).toEqual([
      { id: "a1", metadata: { label: "cat" }, embedding: [0.1, 0.2] },
      { id: "2", metadata: {}, embedding: undefined },
    ]);
  });
});

describe("chromaGetToRows", () => {
  it("transposes Chroma's parallel-array get() response into rows", () => {
    const rows = chromaGetToRows({
      ids: ["a", "b"],
      metadatas: [{ label: "x" }, null],
      embeddings: [[1, 2], null],
    });
    expect(rows).toEqual([
      { id: "a", metadata: { label: "x" }, embedding: [1, 2] },
      { id: "b", metadata: {}, embedding: undefined },
    ]);
  });
});

describe("pineconeFetchToRows", () => {
  it("normalizes a vectors-by-id map into rows", () => {
    const rows = pineconeFetchToRows({
      v1: { id: "v1", values: [0.5], metadata: { source: "doc1" } },
    });
    expect(rows).toEqual([{ id: "v1", metadata: { source: "doc1" }, embedding: [0.5] }]);
  });
});

describe("vectorRowsToTable", () => {
  it("produces id + metadata columns + a JSON embedding column", () => {
    const { columns, rows } = vectorRowsToTable([
      { id: "1", metadata: { label: "cat", score: 0.9 }, embedding: [1, 2, 3] },
      { id: "2", metadata: { label: "dog" } },
    ]);
    expect(columns.map((c) => c.name)).toEqual(["id", "label", "score", "embedding"]);
    expect(rows[0]).toEqual({ id: "1", label: "cat", score: 0.9, embedding: "[1,2,3]" });
    expect(rows[1]).toEqual({ id: "2", label: "dog", score: "", embedding: "" });
  });
});
