// The Data Hub's side of the integrity scan: what is scanned from a version's rows and roles, the key that says when a kept result is stale, the cache, and the role fix.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clean, withExactDuplicates } from "./fixtures";
import type { DatasetMLSchema } from "../../../lib/dataHub/schema/mlSchema";

let versionScan: typeof import("../../../lib/dataHub/integrity/versionScan");
let rolesWith: typeof import("../../../lib/dataHub/integrity/fixes").rolesWith;

beforeEach(async () => {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  versionScan = await import("../../../lib/dataHub/integrity/versionScan");
  ({ rolesWith } = await import("../../../lib/dataHub/integrity/fixes"));
});

const schema = (roles: [string, string][]): DatasetMLSchema => ({ roles: roles.map(([name, role]) => ({ name, role: role as never })), updatedAt: 1 });

describe("what a version is scanned as", () => {
  it("takes the target and the groups from the saved roles, and simulates a split where the data has none", () => {
    const table = clean(100);
    const input = versionScan.integrityInputForVersion(table.headers, table.records, schema([["label", "target"], ["id", "id"], ["colour", "group"], ["x2", "ignore"]]));
    expect(input).toMatchObject({ target: "label", idColumns: ["id"], groupColumns: ["colour"], ignoreColumns: ["x2"], simulate: { seed: 42 } });
  });

  it("still checks the split and the quality of a table with no target", async () => {
    const table = withExactDuplicates(clean(400), 20);
    const input = versionScan.integrityInputForVersion(table.headers, table.records, undefined);
    expect(input.target).toBeNull();
    const report = await versionScan.runScan(input, false);
    expect(report.checked).toContain("S1");
    expect(report.notes.some((note) => note.check === "T1")).toBe(true);
  });

  it("reads a folder of pictures as ids, not as features that predict the label", () => {
    const input = versionScan.integrityInputForVersion(["sample_id", "media_ref", "label"], [], schema([["label", "target"]]));
    expect(input.features).toEqual([]);
    expect(input.idColumns).toEqual(["sample_id", "media_ref"]);
  });
});

describe("the key and the cache", () => {
  it("changes when a role changes, and not otherwise", async () => {
    const table = clean(100);
    const one = versionScan.integrityInputForVersion(table.headers, table.records, schema([["label", "target"]]));
    const two = versionScan.integrityInputForVersion(table.headers, table.records, schema([["label", "target"]]));
    const other = versionScan.integrityInputForVersion(table.headers, table.records, schema([["label", "target"], ["x2", "ignore"]]));
    expect(await versionScan.scanKey("v1", one, false)).toBe(await versionScan.scanKey("v1", two, false));
    expect(await versionScan.scanKey("v1", one, false)).not.toBe(await versionScan.scanKey("v1", other, false));
    expect(await versionScan.scanKey("v1", one, false)).not.toBe(await versionScan.scanKey("v1", one, true));
  });

  it("keeps the last scan of a version and tells whoever is listening", async () => {
    const table = clean(100);
    const input = versionScan.integrityInputForVersion(table.headers, table.records, schema([["label", "target"]]));
    const report = await versionScan.runScan(input, false);
    const heard = vi.fn();
    const stop = versionScan.subscribeScans(heard);
    await versionScan.keepScan("project", "v1", { key: "k", report, at: 5 });
    stop();
    expect(heard).toHaveBeenCalledTimes(1);
    expect((await versionScan.storedScan("project", "v1"))!.report.score).toBe(report.score);
    expect(await versionScan.storedScan("project", "v2")).toBeNull();
  });
});

describe("a role fix", () => {
  it("changes one column and leaves the rest as they were, giving every column a role when none was saved", () => {
    expect(rolesWith(["a", "b", "y"], undefined, "y", "b", "ignore")).toEqual([{ name: "a", role: "feature" }, { name: "b", role: "ignore" }, { name: "y", role: "target" }]);
    const kept = schema([["a", "id"], ["y", "target"]]);
    expect(rolesWith(["a", "b", "y"], kept, "y", "b", "group")).toEqual([{ name: "a", role: "id" }, { name: "b", role: "group" }, { name: "y", role: "target" }]);
  });

  it("makes the leak it fixes disappear on the next scan", async () => {
    const table = clean(400);
    const records = table.records.map((record) => ({ ...record, answer: record.label }));
    const headers = [...table.headers, "answer"];
    const before = await versionScan.runScan(versionScan.integrityInputForVersion(headers, records, schema([["label", "target"], ["id", "id"]])), false);
    const leak = before.findings.find((finding) => finding.check === "T3" && finding.evidence.columns?.includes("answer"))!;
    expect(leak.severity).toBe("blocking");
    const fix = leak.fixes.find((item) => item.kind === "role")!;
    const roles = rolesWith(headers, schema([["label", "target"], ["id", "id"]]), "label", fix.kind === "role" ? fix.column : "", "ignore");
    const after = await versionScan.runScan(versionScan.integrityInputForVersion(headers, records, { roles, updatedAt: 2 }), false);
    expect(after.findings.some((finding) => finding.evidence.columns?.includes("answer") && finding.category === "leakage")).toBe(false);
  });
});
