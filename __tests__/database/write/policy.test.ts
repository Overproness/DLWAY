// The write policy: what each mode lets through and what evidence it asks for. These rules are the safety net — a change to them should have to change a test.

import { describe, it, expect } from "vitest";
import { approvalProblem, canWriteTo, confirmationText, decideWrite, normalizeWritePolicy, tableListed, type WritePolicy } from "../../../lib/database/write/policy";

const policy = (patch: Partial<WritePolicy> = {}): WritePolicy => ({ mode: "ask", tables: [], maxRows: 1000, ...patch });
const orders = { schema: "sales", name: "orders" };

describe("normalizeWritePolicy", () => {
  it("turns anything that isn't a policy into 'off' with the defaults", () => {
    for (const bad of [undefined, null, 5, "auto", [], { mode: "bypass" }, { mode: 3 }]) expect(normalizeWritePolicy(bad)).toEqual({ mode: "off", tables: [], maxRows: 20_000 });
  });

  it("keeps a good policy, trims and de-duplicates the list, and clamps the row limit", () => {
    expect(normalizeWritePolicy({ mode: "dryrun", tables: [" orders ", "ORDERS", "sales.items", 7, "", "x".repeat(400)], maxRows: 50 })).toEqual({
      mode: "dryrun",
      tables: ["orders", "sales.items", "x".repeat(300)],
      maxRows: 50,
    });
    expect(normalizeWritePolicy({ mode: "auto", maxRows: 9_999_999 }).maxRows).toBe(200_000);
    expect(normalizeWritePolicy({ mode: "auto", maxRows: -4 }).maxRows).toBe(20_000);
    expect(normalizeWritePolicy({ mode: "auto", maxRows: "abc" }).maxRows).toBe(20_000);
    expect(normalizeWritePolicy({ mode: "ask", tables: Array.from({ length: 80 }, (_, i) => `t${i}`) }).tables).toHaveLength(50);
  });
});

describe("tableListed", () => {
  it("lets every table through an empty list, and otherwise matches the bare or the schema-qualified name, ignoring case", () => {
    expect(tableListed([], orders)).toBe(true);
    expect(tableListed(["orders"], orders)).toBe(true);
    expect(tableListed(["Sales.Orders"], orders)).toBe(true);
    expect(tableListed(["other.orders"], orders)).toBe(false);
    expect(tableListed(["items"], orders)).toBe(false);
    expect(tableListed(["orders"], { name: "orders" })).toBe(true);
  });
});

describe("decideWrite", () => {
  const write = (kind: "append" | "upsert" | "replace" = "append", rows = 10) => ({ kind, target: orders, rows });

  it("off lets nothing through, whatever the table", () => {
    const decision = decideWrite(policy({ mode: "off" }), write());
    expect(decision.allowed).toBe(false);
    expect(decision.allowed === false && decision.reason).toMatch(/Writing is off/);
  });

  it("a table that isn't on the list, and a write over the row limit, are refused in every mode", () => {
    for (const mode of ["ask", "typed", "dryrun", "auto"] as const) {
      expect(decideWrite(policy({ mode, tables: ["items"] }), write()).allowed).toBe(false);
      expect(decideWrite(policy({ mode, tables: ["orders"], maxRows: 5 }), write("append", 6)).allowed).toBe(false);
      expect(decideWrite(policy({ mode, tables: ["orders"], maxRows: 5 }), write("append", 5)).allowed).toBe(true);
    }
  });

  it("each mode asks for its own evidence", () => {
    expect(decideWrite(policy({ mode: "ask" }), write("append"))).toEqual({ allowed: true, requirement: "ask" });
    expect(decideWrite(policy({ mode: "ask" }), write("upsert"))).toEqual({ allowed: true, requirement: "ask" });
    expect(decideWrite(policy({ mode: "typed" }), write("append"))).toEqual({ allowed: true, requirement: "typed" });
    expect(decideWrite(policy({ mode: "dryrun" }), write("upsert"))).toEqual({ allowed: true, requirement: "dryrun" });
    expect(decideWrite(policy({ mode: "auto", tables: ["orders"] }), write("append"))).toEqual({ allowed: true, requirement: null });
  });

  it("emptying a table and refilling it is the one write an 'ask' connection escalates to typing the name", () => {
    expect(decideWrite(policy({ mode: "ask" }), write("replace"))).toEqual({ allowed: true, requirement: "typed" });
  });

  it("auto without a list of tables is refused: it would mean every table, unasked", () => {
    const decision = decideWrite(policy({ mode: "auto", tables: [] }), write());
    expect(decision.allowed).toBe(false);
    expect(decision.allowed === false && decision.reason).toMatch(/needs the list of tables/);
  });
});

describe("approvalProblem", () => {
  const check = (dryRunSeen = true, fingerprint = "abc") => ({ target: orders, fingerprint, dryRunSeen });

  it("ask: a click is enough, and so is anything stronger; nothing is not", () => {
    expect(approvalProblem("ask", { kind: "ask" }, check())).toBeNull();
    expect(approvalProblem("ask", { kind: "typed", typed: "sales.orders" }, check())).toBeNull();
    expect(approvalProblem("ask", { kind: "dryrun", fingerprint: "abc" }, check(true))).toBeNull();
    expect(approvalProblem("ask", undefined, check())).toMatch(/needs an approval/);
    expect(approvalProblem("ask", { kind: "typed", typed: "wrong" }, check())).toMatch(/needs an approval/);
    expect(approvalProblem("ask", { kind: "dryrun", fingerprint: "abc" }, check(false))).toMatch(/needs an approval/);
  });

  it("typed: the exact name, case and all, and a click doesn't count", () => {
    expect(confirmationText(orders)).toBe("sales.orders");
    expect(approvalProblem("typed", { kind: "typed", typed: "sales.orders" }, check())).toBeNull();
    expect(approvalProblem("typed", { kind: "typed", typed: "Sales.Orders" }, check())).toMatch(/wasn't typed correctly/);
    expect(approvalProblem("typed", { kind: "typed", typed: "orders" }, check())).toMatch(/wasn't typed correctly\. It is "sales.orders"/);
    expect(approvalProblem("typed", { kind: "ask" }, check())).toMatch(/wasn't typed correctly/);
  });

  it("dryrun: only a preview of exactly these rows that the server has on record", () => {
    expect(approvalProblem("dryrun", { kind: "dryrun", fingerprint: "abc" }, check(true))).toBeNull();
    expect(approvalProblem("dryrun", { kind: "ask" }, check())).toMatch(/needs a dry run first/);
    expect(approvalProblem("dryrun", { kind: "typed", typed: "sales.orders" }, check())).toMatch(/needs a dry run first/);
    expect(approvalProblem("dryrun", { kind: "dryrun", fingerprint: "other" }, check(true))).toMatch(/aren't the ones that were previewed/);
    expect(approvalProblem("dryrun", { kind: "dryrun", fingerprint: "abc" }, check(false))).toMatch(/expired or was never made/);
  });
});

describe("canWriteTo", () => {
  it("is Postgres, MySQL and SQL Server only", () => {
    expect(["postgres", "mysql", "mssql"].every(canWriteTo)).toBe(true);
    expect(["mongodb", "redshift", "snowflake", "bigquery", "http", "vector"].some(canWriteTo)).toBe(false);
  });
});
