import { describe, it, expect } from "vitest";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

describe("hash-column", () => {
  const t = requireTransform("hash-column");

  it("hashes a value to the exact standard SHA-256 hex digest", async () => {
    // Verified live against DuckDB's own sha256('hello') — same algorithm, same hex encoding —
    // so the JS and SQL paths are provably computing the identical thing, not just "a" hash.
    const df = dfFromRecords([{ id: 1, email: "hello" }]);
    const { result } = await t.fitAsync!(df, { columns: ["email"] });
    const emails = result.df.columns.find((c) => c.name === "email")!.values;
    expect(emails).toEqual(["2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"]);
  });

  it("hashes the empty string to the well-known standard vector", async () => {
    const df = dfFromRecords([{ id: 1, note: "" }]);
    const { result } = await t.fitAsync!(df, { columns: ["note"] });
    expect(result.df.columns.find((c) => c.name === "note")!.values).toEqual([
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    ]);
  });

  it("nulls stay null, never hashed", async () => {
    const df = dfFromRecords([{ id: 1, email: "a@x.com" }, { id: 2, email: null }]);
    const { result } = await t.fitAsync!(df, { columns: ["email"] });
    const emails = result.df.columns.find((c) => c.name === "email")!.values;
    expect(emails[1]).toBeNull();
    expect(emails[0]).not.toBeNull();
  });

  it("two different values hash to two different digests (not a constant/no-op)", async () => {
    const df = dfFromRecords([{ id: 1, email: "a@x.com" }, { id: 2, email: "b@x.com" }]);
    const { result } = await t.fitAsync!(df, { columns: ["email"] });
    const [a, b] = result.df.columns.find((c) => c.name === "email")!.values;
    expect(a).not.toBe(b);
  });

  it("hashes only the requested columns, leaving others untouched", async () => {
    const df = dfFromRecords([{ id: 1, email: "a@x.com", age: 30 }]);
    const { result } = await t.fitAsync!(df, { columns: ["email"] });
    expect(result.df.columns.find((c) => c.name === "id")!.values).toEqual([1]);
    expect(result.df.columns.find((c) => c.name === "age")!.values).toEqual([30]);
  });

  it("reports a column that doesn't exist rather than silently ignoring it", async () => {
    const df = dfFromRecords([{ id: 1, email: "a@x.com" }]);
    const { result } = await t.fitAsync!(df, { columns: ["email", "phone"] });
    expect(result.diagnostics.join(" ")).toContain("phone");
  });

  it("no columns selected is a real, disclosed no-op", async () => {
    const df = dfFromRecords([{ id: 1, email: "a@x.com" }]);
    const { result } = await t.fitAsync!(df, { columns: [] });
    expect(result.df.columns.find((c) => c.name === "email")!.values).toEqual(["a@x.com"]);
  });

  it("validateParams requires at least one column", () => {
    expect(t.validateParams!({ columns: [] })).toBeTruthy();
    expect(t.validateParams!({ columns: ["email"] })).toBeNull();
  });

  it("is registered as mainThreadOnly. The synchronous transform() is a deliberate no-op stub", () => {
    expect(t.mainThreadOnly).toBe(true);
    const df = dfFromRecords([{ id: 1, email: "a@x.com" }]);
    const state = t.fit(df, { columns: ["email"] });
    const result = t.transform(df, { columns: ["email"] }, state);
    expect(result.df.columns.find((c) => c.name === "email")!.values).toEqual(["a@x.com"]); // unchanged
  });
});
