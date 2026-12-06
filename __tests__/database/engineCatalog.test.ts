// The connection catalog: the website lists every engine; DLWAY Desktop connects to four and shows the rest greyed out at the end.
import { describe, expect, it } from "vitest";
import { catalogOrder, DESKTOP_ENGINES, engineAvailable } from "../../components/studio/datahub/database/engineMeta";
import type { DatabaseEngine } from "../../lib/database/types";

describe("the connection catalog", () => {
  it("lists the nine engines of the website in its own order, all available", () => {
    expect(catalogOrder(false)).toEqual(["postgres", "mysql", "mongodb", "redshift", "snowflake", "bigquery", "mssql", "http", "vector"]);
    for (const engine of catalogOrder(false)) expect(engineAvailable(engine, false)).toBe(true);
  });

  it("offers on the desktop exactly the engines it connects to, first", () => {
    const order = catalogOrder(true);
    const available = order.filter((e) => engineAvailable(e, true));
    expect(new Set(available)).toEqual(new Set(DESKTOP_ENGINES));
    expect(order.slice(0, available.length)).toEqual(available);
    // Then the website's others, each once.
    expect(order.slice(available.length)).toEqual(["mongodb", "snowflake", "bigquery", "mssql", "http", "vector"]);
    expect(new Set(order).size).toBe(order.length);
  });

  it("says which engine a stored profile has is not available", () => {
    for (const engine of ["mongodb", "snowflake", "bigquery", "mssql", "http", "vector"] as DatabaseEngine[]) expect(engineAvailable(engine, true)).toBe(false);
    for (const engine of ["postgres", "mysql", "redshift", "sqlite"] as DatabaseEngine[]) expect(engineAvailable(engine, true)).toBe(true);
  });
});
