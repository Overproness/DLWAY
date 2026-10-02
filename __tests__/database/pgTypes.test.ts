// DATE and TIMESTAMP (without time zone) reach the browser exactly as the database wrote them; every other type is the driver's.

import { describe, it, expect } from "vitest";
import { types } from "pg";
import { PG_DATE_OID, PG_TIMESTAMP_OID, withZonelessDates, zonelessParser } from "../../lib/database/pgTypes";

describe("zoneless dates", () => {
  const parsers = withZonelessDates(types);
  const parse = (oid: number, text: string) => (parsers.getTypeParser(oid) as (v: string) => unknown)(text);

  it("hands a DATE over as written, with no time-zone shift", () => {
    expect(parse(PG_DATE_OID, "2026-01-02")).toBe("2026-01-02");
    expect(parse(PG_DATE_OID, "0001-01-01")).toBe("0001-01-01");
  });

  it("hands a TIMESTAMP without a zone over as written", () => {
    expect(parse(PG_TIMESTAMP_OID, "2026-01-02 10:30:00")).toBe("2026-01-02 10:30:00");
    expect(parse(PG_TIMESTAMP_OID, "2026-01-02 10:30:00.123456")).toBe("2026-01-02 10:30:00.123456");
  });

  it("leaves every other type to the driver, including a timestamp that has a zone", () => {
    expect(parse(23, "42")).toBe(42); // int4
    expect(parse(16, "t")).toBe(true); // bool
    expect(parse(1184, "2026-01-02 10:30:00+00")).toBeInstanceOf(Date); // timestamptz: an instant, which a Date is right for
    expect(zonelessParser(1184)).toBeNull();
    expect(zonelessParser(25)).toBeNull();
  });

  it("is a different answer from the driver's default for the two types it changes", () => {
    expect(types.getTypeParser(PG_DATE_OID)("2026-01-02")).toBeInstanceOf(Date);
    expect(parse(PG_DATE_OID, "2026-01-02")).not.toBeInstanceOf(Date);
  });
});
