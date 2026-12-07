import { writeFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";

const lowerOne = (ch: string) => (ch === "İ" ? "i" : ch.toLowerCase());
const foldNFD = (ch: string) => lowerOne(ch).normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");

describe.skipIf(!DUCKDB_ENABLED)("probe", () => {
  it("compares strip_accents(lower(chr(CAST(i AS INTEGER)))) with a JS fold", async () => {
    const engine = await realEngine();
    const res = await engine.query(`SELECT i, lower(chr(CAST(i AS INTEGER))) AS l, strip_accents(lower(chr(CAST(i AS INTEGER)))) AS s FROM range(128, 196608) t(i) WHERE i NOT BETWEEN 55296 AND 57343`);
    let same = 0; const diffs: string[] = []; let changedByFold = 0;
    for (const row of res.rows as unknown[][]) {
      const cp = Number(row[0]); const ch = String.fromCodePoint(cp); const sql = String(row[2]); const js = foldNFD(ch);
      if (sql !== lowerOne(ch)) changedByFold++;
      if (sql === js) same++; else diffs.push(`U+${cp.toString(16).toUpperCase()} ${ch} sql=${JSON.stringify(sql)} (${[...sql].map(c=>c.codePointAt(0)!.toString(16)).join(",")}) js=${JSON.stringify(js)} (${[...js].map(c=>c.codePointAt(0)!.toString(16)).join(",")})`);
    }
    writeFileSync("/tmp/claude-0/s/130482785962/scratchpad/sortfold.txt", `same=${same} diff=${diffs.length} changed=${changedByFold}\n` + diffs.join("\n"));
    expect(true).toBe(true);
  }, 120000);
});
