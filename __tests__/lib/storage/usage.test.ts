// The storage manager's arithmetic: what each item holds, what deleting it gives back, and that the modules add up.

import { describe, it, expect } from "vitest";
import { blobHashesIn, computeUsage, jsonBytes, UNUSED_FILES_ID, type ProviderItem } from "../../../lib/storage/usage";

const h = (c: string) => `sha256-${c.repeat(64)}`;
const blobs = (entries: Record<string, number>) => new Map(Object.entries(entries).map(([hash, size]) => [hash, { size }]));
const item = (id: string, module: ProviderItem["module"], hashes: string[], ownBytes = 0, extra: Partial<ProviderItem> = {}): ProviderItem => ({
  id, providerId: "test", module, kind: "asset", title: id, hashes, ownBytes, actions: ["delete"], ...extra,
});

describe("blobHashesIn", () => {
  it("finds content hashes and the old flat store's keys, each once, wherever they sit in the JSON", () => {
    const text = JSON.stringify({ a: { blob: { hash: h("a") } }, again: h("a"), big: `mrkl-${"b".repeat(64)}`, metadata: { blobKey: "dataset-1", rowIndexKey: "rows-1", other: "dataset-9" } });
    expect(blobHashesIn(text).sort()).toEqual([h("a"), `mrkl-${"b".repeat(64)}`, "legacy-dataset-1", "legacy-rows-1"].sort());
  });

  it("finds nothing in text that names no file, and ignores a hash that is too short", () => {
    expect(blobHashesIn(JSON.stringify({ x: "sha256-abc", y: "hello" }))).toEqual([]);
  });
});

describe("jsonBytes", () => {
  it("measures a record as JSON, and gives 0 for what cannot be serialised", () => {
    expect(jsonBytes({ a: 1 })).toBe(7);
    expect(jsonBytes(undefined)).toBe(0);
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(jsonBytes(loop)).toBe(0);
  });
});

describe("computeUsage", () => {
  it("counts an item's files and records as what it holds, and frees both when nothing else names the files", () => {
    const result = computeUsage([item("model", "modelBuilder", [h("a")], 100)], blobs({ [h("a")]: 1000 }));
    const [model] = result.items;
    expect(model.bytes).toBe(1100);
    expect(model.frees).toBe(1100);
    expect(model.sharesWith).toEqual([]);
    expect(result.totalBytes).toBe(1100);
  });

  it("counts a shared file in full for each item, frees it for neither, and names who shares it", () => {
    const result = computeUsage(
      [item("original", "dataHub", [h("a"), h("b")], 10), item("copy", "dataHub", [h("a")], 20)],
      blobs({ [h("a")]: 500, [h("b")]: 300 }),
    );
    const original = result.items.find((i) => i.id === "original")!;
    const copy = result.items.find((i) => i.id === "copy")!;
    expect(original.bytes).toBe(810);
    expect(original.frees).toBe(310); // its own records and file b; file a is the copy's too
    expect(original.sharesWith).toEqual([{ id: "copy", title: "copy" }]);
    expect(copy.bytes).toBe(520);
    expect(copy.frees).toBe(20);
    expect(result.fileBytes).toBe(800); // file a once
    expect(result.totalBytes).toBe(830);
  });

  it("makes the modules add up to the total, giving a shared file to the first module in the fixed order", () => {
    const result = computeUsage(
      [item("m", "modelBuilder", [h("a")], 5), item("d", "dataHub", [h("a")], 7), item("p", "pipelines", [], 11)],
      blobs({ [h("a")]: 1000 }),
    );
    const byModule = Object.fromEntries(result.modules.map((m) => [m.module, m.bytes]));
    expect(byModule).toEqual({ dataHub: 1007, modelBuilder: 5, pipelines: 11 });
    expect(result.modules.reduce((sum, m) => sum + m.bytes, 0)).toBe(result.totalBytes);
    expect(result.modules.map((m) => m.module)).toEqual(["dataHub", "pipelines", "modelBuilder"]); // largest first
  });

  it("makes the files nothing names one reclaimable item, in 'other'", () => {
    const result = computeUsage([item("model", "modelBuilder", [h("a")])], blobs({ [h("a")]: 100, [h("x")]: 40, [h("y")]: 60 }));
    const unused = result.items.find((i) => i.id === UNUSED_FILES_ID)!;
    expect(unused).toMatchObject({ kind: "unusedFiles", module: "other", bytes: 100, frees: 100, actions: ["delete"] });
    expect(unused.hashes.sort()).toEqual([h("x"), h("y")].sort());
    expect(unused.subtitle).toContain("2 files");
    expect(result.modules.find((m) => m.module === "other")!.bytes).toBe(100);
    expect(result.totalBytes).toBe(200);
  });

  it("adds no unused-files item when every file is named", () => {
    const result = computeUsage([item("model", "modelBuilder", [h("a")])], blobs({ [h("a")]: 100 }));
    expect(result.items.find((i) => i.id === UNUSED_FILES_ID)).toBeUndefined();
  });

  it("counts a file an item names that the blob store does not hold as missing, and not as bytes", () => {
    const result = computeUsage([item("moved", "dataHub", [h("a"), h("gone")], 3)], blobs({ [h("a")]: 10 }));
    expect(result.items[0]).toMatchObject({ bytes: 13, frees: 13, missingFiles: 1 });
  });

  it("lists items largest first, and a name repeated in the hashes counts once", () => {
    const result = computeUsage([item("small", "code", [], 1), item("big", "code", [h("a"), h("a")], 1)], blobs({ [h("a")]: 50 }));
    expect(result.items.map((i) => i.id)).toEqual(["big", "small"]);
    expect(result.items[0].bytes).toBe(51);
  });

  it("returns an empty, zero report for an empty project", () => {
    expect(computeUsage([], new Map())).toEqual({ items: [], modules: [], fileBytes: 0, totalBytes: 0 });
  });
});
