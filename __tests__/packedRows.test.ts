import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { packRows, unpackRows, type PackedRows } from "@/lib/ml/packedRows";

function workerUnpack(): (packed: PackedRows) => Record<string, unknown>[] {
  const source = readFileSync(path.join(__dirname, "..", "public", "tfjs-worker.js"), "utf8");
  const body = source.split("// dlwayUnpackRows:start")[1].split("// dlwayUnpackRows:end")[0];
  return new Function(`${body}; return dlwayUnpackRows;`)() as (packed: PackedRows) => Record<string, unknown>[];
}

const records: Record<string, unknown>[] = [];
for (let i = 0; i < 9000; i++) {
  records.push({ age: i % 5 === 0 ? null : i / 3, name: `p${i}`, flag: i % 2 === 0, scaled: i % 7 === 0 ? NaN : -i, gone: i % 11 === 0 ? undefined : i, when: i === 3 ? new Date(0) : "x", nested: { b: 1, a: [i] } });
}
records.push({ age: Infinity, name: null, extra: "only here" });
records.push({});

describe("packRows", () => {
  it("gives back what a JSON round trip gives", async () => {
    const expected = JSON.parse(JSON.stringify(records));
    const { packed, transfer } = await packRows(records);
    expect(unpackRows(packed)).toEqual(expected);
    expect(workerUnpack()(packed)).toEqual(expected);
    expect(transfer.length).toBeGreaterThan(0);
    expect(packed.columns.find((_, index) => packed.keys[index] === "age")?.kind).toBe("number");
  });
  it("can be cloned for postMessage with its buffers moved", async () => {
    const { packed, transfer } = await packRows(records.slice(0, 100));
    const copy = structuredClone(packed, { transfer });
    expect(unpackRows(copy)).toEqual(JSON.parse(JSON.stringify(records.slice(0, 100))));
  });
  it("handles no rows", async () => {
    const { packed } = await packRows([]);
    expect(unpackRows(packed)).toEqual([]);
  });
});

describe("packRows from the rows records were made from", () => {
  it("gives the same records as packing the records themselves", async () => {
    const { noteRecordRows } = await import("@/lib/ml/recordRows");
    const headers = ["a", "b", "c"];
    const rows: unknown[][] = Array.from({ length: 5000 }, (_, i) => [i / 3, i % 4 === 0 ? null : `t${i}`, i % 6 === 0 ? NaN : i]);
    const made = rows.map((row) => Object.fromEntries(headers.map((h, c) => [h, row[c]])));
    noteRecordRows(made, () => ({ headers, rows }));
    const { packed } = await packRows(made);
    expect(unpackRows(packed)).toEqual(JSON.parse(JSON.stringify(made)));
    expect(packed.columns[0].kind).toBe("number");
  });
});

describe("featureMatrix", () => {
  it("reads the same numbers from rows as from records", async () => {
    const { featureMatrix, noteRecordRows } = await import("@/lib/ml/recordRows");
    const headers = ["a", "b", "y"];
    const rows: unknown[][] = Array.from({ length: 4500 }, (_, i) => [i / 2, i % 3 === 0 ? "" : `${i}`, i % 2]);
    const made = rows.map((row) => ({ a: row[0], b: row[1], y: row[2] }));
    const plain = made.map((record) => ({ ...record }));
    noteRecordRows(made, () => ({ headers, rows }));
    const picks = [4499, 0, 17, 3000];
    expect(await featureMatrix(made, picks, ["b", "a"])).toEqual(await featureMatrix(plain, picks, ["b", "a"]));
    expect(await featureMatrix(plain, picks, ["b", "a"])).toEqual(picks.map((i) => [Number(plain[i].b) || 0, Number(plain[i].a) || 0]));
  });
});
