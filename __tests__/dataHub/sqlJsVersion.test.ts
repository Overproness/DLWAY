import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SQLJS_VERSION } from "../../lib/dataHub/parse/sqlite";

// The web loads sql.js's wasm from a CDN pinned to SQLJS_VERSION while the script that loads it comes from the installed package. A wasm of another minor version can
// leave `initSqlJs` waiting for ever (the desktop app had 1.17.0 installed against the 1.14.1 wasm and a SQLite import "finished" with no table: decision D-34).
describe("the sql.js wasm the web fetches", () => {
  it("is the same minor version as the installed sql.js", () => {
    const installed = JSON.parse(readFileSync(join(process.cwd(), "node_modules", "sql.js", "package.json"), "utf8")).version as string;
    const minor = (v: string) => v.split(".").slice(0, 2).join(".");
    expect(minor(SQLJS_VERSION), `the CDN pin is ${SQLJS_VERSION} and sql.js ${installed} is installed: change SQLJS_VERSION in lib/dataHub/parse/sqlite.ts (and check an import of a small .sqlite file in a browser)`).toBe(minor(installed));
  });
});
