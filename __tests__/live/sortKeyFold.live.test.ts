// Opt-in: the text sort key of lib/text/compareText.ts (ignoring case and accents, then exactly) is the one DuckDB's `strip_accents(lower(x))` gives, and a Sort Rows step orders
// text the same in memory and in SQL (compileSql.ts) on a REAL DuckDB. Needs DLWAY_LIVE_DUCKDB=wasm. (docs/native-port/19 D1, widened 7 December 2026)
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { compileStepsWithMultiInput } from "../../lib/dataHub/transform/compileMultiInputSql";
import { sortKey } from "../../lib/text/compareText";
import type { DataFrame, PipelineStep, PreprocessingPipeline } from "../../lib/ml/preprocessing/types";

/** Letters added to Unicode after the tables of the DuckDB this was checked against (1.33 of the WebAssembly build; the native one is 1.5): DuckDB leaves them as they are. */
const NEWER_THAN_DUCKDB: [number, number][] = [
  [0x897, 0x897], [0x1c89, 0x1c89], [0xa7cb, 0xa7cc], [0xa7da, 0xa7da], [0xa7dc, 0xa7dc], [0x105c9, 0x105c9], [0x105e4, 0x105e4], [0x10d50, 0x10d65], [0x10d69, 0x10d6d],
  [0x10efc, 0x10efc], [0x11383, 0x11383], [0x11385, 0x11385], [0x1138e, 0x1138e], [0x11391, 0x11391], [0x113b8, 0x113c0], [0x113c2, 0x113c2], [0x113c5, 0x113c5],
  [0x113c7, 0x113ca], [0x113cc, 0x113d0], [0x113d2, 0x113d2], [0x113e1, 0x113e2], [0x11f5a, 0x11f5a], [0x1611e, 0x1612f], [0x16d68, 0x16d6a], [0x1e5ee, 0x1e5ef],
];
/** The bytes of a text, as DuckDB's hex() writes them: comparing bytes keeps the result's text decoder out of it (it drops a byte order mark at the start of a text). */
const hexOf = (text: string): string => Buffer.from(text, "utf8").toString("hex").toUpperCase();
const isNewer = (cp: number) => NEWER_THAN_DUCKDB.some(([a, b]) => cp >= a && cp <= b);

const pipelineOf = (steps: PipelineStep[]): PreprocessingPipeline => ({ id: "p", name: "p", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 });

describe.skipIf(!DUCKDB_ENABLED)("the text sort key is DuckDB's", { timeout: 300_000 }, () => {
  it("is strip_accents(lower(x)) for every code point up to U+2FFFF, except the letters DuckDB's tables do not have yet", async () => {
    const engine = await realEngine();
    const res = await engine.query(`SELECT i, hex(strip_accents(lower(chr(CAST(i AS INTEGER))))) AS s FROM range(128, 196608) t(i) WHERE i NOT BETWEEN 55296 AND 57343`);
    const wrong: string[] = [];
    let same = 0;
    for (const row of res.rows as unknown[][]) {
      const cp = Number(row[0]);
      if (hexOf(sortKey(String.fromCodePoint(cp))) === String(row[1])) same++;
      else if (!isNewer(cp)) wrong.push(`U+${cp.toString(16).toUpperCase()}`);
    }
    expect(wrong, "code points where the browser's key differs from DuckDB's").toEqual([]);
    expect(same).toBeGreaterThan(194_000);
  });

  it("is the same on texts made of several parts: marks that follow letters, Hangul pieces, ligatures, a byte order mark", async () => {
    const engine = await realEngine();
    const parts = ["e", "E", "é", "É", "́", "̈", "n", "ñ", "̃", "ø", "ß", "ẞ", "ﬁ", "²", "İ", "i", "ı", "Σ", "ς", "σ", "ᄀ", "ᅡ", "ᆨ", "가", "ǆ", "Ǆ", "ǅ", "﻿", "Ω", "Ω", "ą", "ą", "ǖ", "ṩ", "x", "Z", "z", " ", "-", "1", "😀", "\u{10000}", "ｱ", "ア"];
    let seed = 11;
    const next = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const texts = Array.from({ length: 4000 }, () => Array.from({ length: 1 + Math.floor(next() * 5) }, () => parts[Math.floor(next() * parts.length)]).join(""));
    const quoted = texts.map((t, i) => `(${i}, '${t.replace(/'/g, "''")}')`).join(", ");
    const res = await engine.query(`SELECT i, hex(strip_accents(lower(t))) FROM (VALUES ${quoted}) v(i, t)`);
    // The texts come from the list, not from the result: reading a text back drops a byte order mark at its start.
    const wrong = (res.rows as unknown[][]).filter((r) => hexOf(sortKey(texts[Number(r[0])])) !== String(r[1])).map((r) => JSON.stringify([texts[Number(r[0])], String(r[1]), hexOf(sortKey(texts[Number(r[0])]))]));
    expect(wrong.slice(0, 10)).toEqual([]);
  });

  it("orders a Sort Rows step the same in memory and in SQL, ascending and descending", async () => {
    const engine = await realEngine();
    const parts = ["e", "E", "é", "É", "è", "ë", "́", "n", "ñ", "ø", "ß", "z", "Z", "ü", "u", "U", "Ü", "İ", "i", "I", "ı", "σ", "ς", "Σ", "가", "a", "A", "à", "1", " ", "-", "😀"];
    let seed = 5;
    const next = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const texts = [...new Set(Array.from({ length: 1500 }, () => Array.from({ length: 1 + Math.floor(next() * 4) }, () => parts[Math.floor(next() * parts.length)]).join("")))];
    const name = "sk_t";
    await engine.query(`CREATE TABLE ${name} (s VARCHAR)`);
    await engine.query(`INSERT INTO ${name} VALUES ${texts.map((t) => `('${t.replace(/'/g, "''")}')`).join(", ")}`);
    const df = { rowCount: texts.length, columns: [{ name: "s", type: "string", values: texts }] } as DataFrame;
    for (const direction of ["asc", "desc"] as const) {
      const steps: PipelineStep[] = [{ id: "s", transformId: "sort-rows", enabled: true, params: { columns: [{ column: "s", direction }] } }];
      const compiled = await compileStepsWithMultiInput(steps, name, { projectId: "p", engine });
      expect(compiled.blockedAtStepId, direction).toBeNull();
      const sql = (await engine.query(compiled.sql!)).rows.map((r) => String((r as unknown[])[0]));
      const js = (await PipelineRunner.fitTransform(pipelineOf(steps), df)).df.columns[0].values.map(String);
      // Where the two differ, the texts in question must differ only by a character DuckDB's tables lack (none are in this alphabet).
      const firstWrong = sql.findIndex((v, i) => v !== js[i]);
      expect(firstWrong, firstWrong < 0 ? "" : `${direction}: row ${firstWrong}: SQL ${JSON.stringify(sql[firstWrong])} vs JS ${JSON.stringify(js[firstWrong])}`).toBe(-1);
    }
  });
});
