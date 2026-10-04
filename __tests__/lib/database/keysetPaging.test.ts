// The queries behind "read in key order": what is asked of each SQL dialect, with the values bound rather than written in, and the
// small helpers that turn a row into a key and a request into the columns to order by.

import { describe, it, expect } from "vitest";
import { buildKeysetPage, buildUpperBoundQuery, keyOfRow, pagingValueOf, resolveKeyColumns } from "../../../lib/database/keysetPaging";

describe("buildKeysetPage", () => {
  it("reads the first page of a table by its key, with nothing to resume after", () => {
    expect(buildKeysetPage({ dialect: "postgres", table: '"public"."orders"', keyColumns: ["id"], limit: 500 })).toEqual({ sql: 'select * from "public"."orders" order by "id" limit 500', params: [] });
    expect(buildKeysetPage({ dialect: "mysql", table: "`shop`.`orders`", keyColumns: ["id"], limit: 500 })).toEqual({ sql: "select * from `shop`.`orders` order by `id` limit 500", params: [] });
    expect(buildKeysetPage({ dialect: "mssql", table: '"dbo"."orders"', keyColumns: ["id"], limit: 500 })).toEqual({ sql: 'select top (500) * from "dbo"."orders" order by "id"', params: [] });
  });

  it("resumes after a key and stops at the upper bound, with each value bound in the dialect's own way", () => {
    const pg = buildKeysetPage({ dialect: "postgres", table: '"t"', keyColumns: ["id"], limit: 10, after: [41], upTo: [99] });
    expect(pg).toEqual({ sql: 'select * from "t" where "id" > $1 and "id" <= $2 order by "id" limit 10', params: [41, 99] });
    const my = buildKeysetPage({ dialect: "mysql", table: "`t`", keyColumns: ["id"], limit: 10, after: [41], upTo: [99] });
    expect(my).toEqual({ sql: "select * from `t` where `id` > ? and `id` <= ? order by `id` limit 10", params: [41, 99] });
    const ms = buildKeysetPage({ dialect: "mssql", table: '"t"', keyColumns: ["id"], limit: 10, after: [41], upTo: [99] });
    expect(ms).toEqual({ sql: 'select top (10) * from "t" where "id" > @p1 and "id" <= @p2 order by "id"', params: [41, 99] });
  });

  it("writes a composite key as nested comparisons that work without row-value syntax, binding each value where it is used", () => {
    const query = buildKeysetPage({ dialect: "postgres", table: '"t"', keyColumns: ["region", "id"], limit: 5, after: ["east", 7] });
    expect(query.sql).toBe('select * from "t" where ("region" > $1 or ("region" = $2 and "id" > $3)) order by "region", "id" limit 5');
    expect(query.params).toEqual(["east", "east", 7]);
    const upper = buildKeysetPage({ dialect: "mysql", table: "`t`", keyColumns: ["a", "b", "c"], limit: 5, upTo: [1, 2, 3] });
    expect(upper.sql).toBe("select * from `t` where (`a` < ? or (`a` = ? and (`b` < ? or (`b` = ? and `c` <= ?)))) order by `a`, `b`, `c` limit 5");
    expect(upper.params).toEqual([1, 1, 2, 2, 3]);
  });

  it("adds the incremental filter first, and keeps the bound values in the order the placeholders appear", () => {
    const query = buildKeysetPage({ dialect: "postgres", table: '"t"', keyColumns: ["id"], limit: 5, after: [3], upTo: [9], incremental: { column: "updated_at", since: "2026-01-02 10:00:00" } });
    expect(query.sql).toBe('select * from "t" where "updated_at" >= $1 and "id" > $2 and "id" <= $3 order by "id" limit 5');
    expect(query.params).toEqual(["2026-01-02 10:00:00", 3, 9]);
    // with no position yet the filter is left out: the first incremental read is the whole table
    expect(buildKeysetPage({ dialect: "postgres", table: '"t"', keyColumns: ["id"], limit: 5, incremental: { column: "updated_at" } }).sql).toBe('select * from "t" order by "id" limit 5');
  });

  it("quotes every identifier, so a column named like SQL is only a name", () => {
    const query = buildKeysetPage({ dialect: "postgres", table: '"t"', keyColumns: ['id"; drop table t; --'], limit: 1, after: [1] });
    expect(query.sql).toContain('"id""; drop table t; --" > $1');
    const my = buildKeysetPage({ dialect: "mysql", table: "`t`", keyColumns: ["a`b"], limit: 1 });
    expect(my.sql).toContain("`a``b`");
  });

  it("refuses a key with no columns, and a resume key of the wrong length", () => {
    expect(() => buildKeysetPage({ dialect: "postgres", table: '"t"', keyColumns: [], limit: 5 })).toThrow(/at least one column/);
    expect(() => buildKeysetPage({ dialect: "postgres", table: '"t"', keyColumns: ["a", "b"], limit: 5, after: [1] })).toThrow(/1 value\(s\) but the key has 2/);
    expect(() => buildKeysetPage({ dialect: "postgres", table: '"t"', keyColumns: ["a"], limit: 5, upTo: [1, 2] })).toThrow(/upper-bound key has 2/);
  });

  it("keeps the page size a whole number of at least one", () => {
    expect(buildKeysetPage({ dialect: "postgres", table: '"t"', keyColumns: ["id"], limit: 0 }).sql).toMatch(/limit 1$/);
    expect(buildKeysetPage({ dialect: "postgres", table: '"t"', keyColumns: ["id"], limit: 7.9 }).sql).toMatch(/limit 7$/);
  });
});

describe("buildUpperBoundQuery", () => {
  it("asks for the highest key, among the rows the incremental filter lets through", () => {
    expect(buildUpperBoundQuery({ dialect: "postgres", table: '"t"', keyColumns: ["id"] })).toEqual({ sql: 'select "id" from "t" order by "id" desc limit 1', params: [] });
    expect(buildUpperBoundQuery({ dialect: "mssql", table: '"t"', keyColumns: ["a", "b"], incremental: { column: "u", since: 5 } })).toEqual({ sql: 'select top (1) "a", "b" from "t" where "u" >= @p1 order by "a" desc, "b" desc', params: [5] });
    expect(buildUpperBoundQuery({ dialect: "mysql", table: "`t`", keyColumns: ["id"], incremental: { column: "u", since: "2026-01-01" } }).sql).toBe("select `id` from `t` where `u` >= ? order by `id` desc limit 1");
  });
});

describe("keys from rows", () => {
  it("sends numbers as numbers, big integers and dates as text, and text as it is", () => {
    expect(pagingValueOf(41)).toBe(41);
    expect(pagingValueOf("a-uuid")).toBe("a-uuid");
    expect(pagingValueOf(BigInt("9007199254740993"))).toBe("9007199254740993");
    expect(pagingValueOf(new Date("2026-03-01T10:00:00.000Z"))).toBe("2026-03-01T10:00:00.000Z");
  });

  it("can't use an empty, binary, boolean or invalid value as part of a key", () => {
    for (const value of [null, undefined, true, Number.NaN, new Date("nope"), new Uint8Array([1])]) expect(pagingValueOf(value)).toBeNull();
    expect(keyOfRow({ id: 1, region: "east" }, ["region", "id"])).toEqual(["east", 1]);
    expect(keyOfRow({ id: null, region: "east" }, ["region", "id"])).toBeNull();
    expect(keyOfRow({ region: "east" }, ["region", "id"])).toBeNull();
  });
});

describe("resolveKeyColumns", () => {
  it("uses the columns asked for, else the primary key, else nothing", () => {
    expect(resolveKeyColumns(["id"], ["other"], ["id", "other"])).toEqual({ ok: true, columns: ["id"] });
    expect(resolveKeyColumns(undefined, ["pk"], ["pk", "x"])).toEqual({ ok: true, columns: ["pk"] });
    expect(resolveKeyColumns([], undefined, ["x"])).toBeNull();
  });

  it("spells a column the way the table does, and names one it doesn't have", () => {
    expect(resolveKeyColumns(["ID"], undefined, ["id", "name"])).toEqual({ ok: true, columns: ["id"] });
    expect(resolveKeyColumns(["nope"], undefined, ["id"])).toEqual({ ok: false, message: "The table has no column “nope” to read it in order by." });
  });
});
