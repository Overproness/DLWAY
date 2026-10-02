// How the Postgres driver turns DATE and TIMESTAMP (without time zone) values into JavaScript. By default `pg` builds a Date at the
// SERVER's local midnight, which then goes out as a UTC instant: on a server at UTC+5 the date 2026-01-02 reaches the browser as
// 2026-01-01T19:00:00.000Z, a day early. These two column types carry no zone, so they are handed over exactly as the database
// wrote them ("2026-01-02", "2026-01-02 10:30:00"). Types that do carry a zone (timestamptz) are left to the driver.

export const PG_DATE_OID = 1082;
export const PG_TIMESTAMP_OID = 1114;

const asWritten = (value: string): string => value;

/** The parser to use for a column type, or null to leave it to the driver. */
export function zonelessParser(oid: number): ((value: string) => string) | null {
  return oid === PG_DATE_OID || oid === PG_TIMESTAMP_OID ? asWritten : null;
}

/** The `types` option of a pg Pool/Client: the driver's own parsers, except for the two zoneless date types. */
export function withZonelessDates(driverTypes: { getTypeParser(oid: number, format?: string): unknown }): { getTypeParser: (oid: number, format?: string) => unknown } {
  return { getTypeParser: (oid, format) => zonelessParser(oid) ?? driverTypes.getTypeParser(oid, format) };
}
