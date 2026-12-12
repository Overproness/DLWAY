// The steps PrepFlow may run on slices of a table (lib/ml/preprocessing/rowWise.ts): each, run on one table whole and in slices of 1, 3 and 7 rows with the slices put together, gives the
// same table. A step that looked across rows (a column-wide inference, a vocabulary, a rank) would differ here, and so would a step added to the list that should not be in it.
import { describe, it, expect } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { ROW_WISE_STEP_IDS, isRowWise } from "../../lib/ml/preprocessing/rowWise";
import { runStepOnMainThread } from "../../lib/ml/preprocessing/graph/graphRunner";
import { dfFromRecords, serializeDataFrame, type DataFrame } from "../../lib/ml/preprocessing/types";

const TEXT = [
  "The quick brown fox jumps over the lazy dog", "Ich liebe diesen wunderbaren Film, er ist großartig", "terrible, awful, bad service and I hate it", "", null, "Le chat est sur la table et il dort",
  "Visit https://example.com/a/b?id=7&ref=x#top now", "Great product! Love it, would buy again", "contact: ann@example.com or +1 555 0100", "Hola, ¿cómo estás? Muy bien, gracias", "Paris and London are cities; Anna Smith lives in Berlin",
  "http://localhost:8080/path", "ftp://files.example.org/readme.txt", "10.0.0.1", "192.168.1.255", "not an ip", "3232235777", "12345", "stem running runs runner easily happily", "A1B2C3 ab12 x9",
];
const rows = TEXT.map((text, i) => ({ id: i, text, url: text, ip: ["10.0.0.1", "192.168.1.255", "not an ip", null, "3232235777", "0.0.0.0", "255.255.255.255"][i % 7], start: ["2024-01-31", "2023-12-25", "2024-02-29", null, "2020-02-29", "2024-03-01", "bad", "2024-01-01"][i % 8], end: ["2024-02-01", "2024-01-31", "2024-03-01", "2024-01-01", "2021-02-28", null, "2024-03-01", "2024-12-31"][i % 8] , name: ["Robert", "Rupert", "Smith", "Smyth", "Ann", "Anne", null, "Lee"][i % 8], money: ["1.234,56", "(1,234.50)", "€ 12", "12%", "bad", "", "7", "1e3"][i % 8], when: ["05/01/2024", "25/01/2024", "2024-03-05", "bad", "5 janvier 2024", null, "01/05/2024", "2024-12-31"][i % 8], fuel: ["gas, gasoline", "Diesel;gas", "petrol,petrol", null, "", "a,b,,c", "x, gas", "GAS"][i % 8], spaced: ["  a b  ", "x\u00a0", " Title Case ", null, "MiXeD-case word", "", "plain", "\t tab\t"][i % 8], key: ["a", "b", "c", "d", null, "zz"][i % 6] }));

const CASES: Record<string, Record<string, unknown>[]> = {
  stem: [{ column: "text" }, { column: "text", algorithm: "simple", outputFormat: "array-json" }],
  "regex-extract": [{ column: "text", pattern: "(\\w+)@(\\w+)", groupIndex: 2, newColumnName: "domain" }, { column: "text", pattern: "\\d+", flags: "g", groupIndex: 0, removeOriginal: true }],
  "url-parse": [{ column: "url", extract: ["hostname", "pathname", "protocol", "param:id"] }],
  "ip-convert": [{ column: "ip", direction: "to-int" }, { column: "ip", direction: "to-string", newColumnName: "ip_text" }],
  "detect-language": [{ column: "text" }],
  "score-sentiment": [{ column: "text" }, { column: "text", positiveAbove: 0.3, negativeBelow: -0.3, outputName: "mood" }],
  "text-tokens": [{ column: "text", language: "en", removeNumbers: true, minLength: 3, outputName: "words" }, { column: "text", language: "none", lowercase: false, stem: true }],
  "date-difference": [{ startColumn: ["start"], endColumn: ["end"], unit: "month" }, { startColumn: ["start"], endColumn: ["end"], unit: "day" }, { startColumn: ["start"], endColumn: ["end"], unit: "year", monthCount: "calendar" }],
  "normalize-case": [{ to: "lowercase" }, { to: "titlecase", columns: ["spaced", "fuel"] }, { to: "uppercase", columns: ["name"] }],
  "trim-whitespace": [{ mode: "both" }, { mode: "left", columns: ["spaced"] }, { mode: "right" }],
  "normalize-delimited-tokens": [
    { column: "fuel", mappings: [{ fromValues: ["gas", "gasoline", "petrol"], toValue: "Gasoline" }, { fromValues: ["Diesel"], toValue: "Diesel" }] },
    { column: "fuel", delimiter: ";", outputDelimiter: "|", unmappedBehavior: "drop_token", dedupe: false, mappings: [{ fromValues: ["gas"], toValue: "G" }] },
  ],
  "remove-stopwords": [{ column: "text" }, { column: "text", customStopwords: "fox, QUICK", outputFormat: "array-json" }],
  "relational-features": [
    {
      joinKey: "key",
      aggregations: [
        { sourceDatasetSnapshot: serializeDataFrame(dfFromRecords([{ k: "a", v: 1 }, { k: "a", v: 2 }, { k: "b", v: 5 }, { k: "c", v: null }])), sourceJoinKey: "k", sourceColumn: "v", aggFn: "sum", newColumnName: "v_sum" },
        { sourceDatasetSnapshot: serializeDataFrame(dfFromRecords([{ k: "a", v: 1 }, { k: "a", v: 2 }, { k: "b", v: 5 }, { k: "c", v: null }])), sourceJoinKey: "k", sourceColumn: "v", aggFn: "count", newColumnName: "v_n" },
      ],
    },
  ],
  "phonetic-fingerprint": [{ algorithm: "soundex", mode: "add-column" }, { algorithm: "soundex", mode: "add-column", columns: ["name"] }],
  "dictionary-replace": [{ columns: ["name"], dictionary: "Robert\nSmith\nAnne", maxDistance: 1 }, { columns: ["text"], level: "word", dictionary: "quick\nbrown\ngreat\nproduct", maxDistance: 2, reportColumn: "fixes" }],
  "extract-keywords": [{ column: "text", method: "rake", output: "rows", top: 3 }, { column: "text", method: "rake", language: "de", outputName: "kw" }],
  "tag-text": [{ column: "text", operation: "entities" }, { column: "text", operation: "pos", outputName: "pos" }, { column: "text", operation: "dictionary", dictionary: "fox = ANIMAL\nlondon = CITY", layout: "columns" }],
  tokenize: [{ column: "text", scheme: "wordpiece-hashing", vocabSize: 100, sequenceLength: 6 }, { column: "text", scheme: "character", vocabSize: 50, sequenceLength: 8, removeOriginal: true, newColumnName: "chars" }],
  "parse-values": [
    { columns: ["money"], kind: "number" },
    { columns: ["money"], kind: "number", decimal: ",", suffix: "_num" },
    { columns: ["when"], kind: "date", formats: "yyyy-MM-dd; dd/MM/yyyy" },
    { columns: ["when"], kind: "date", dayFirst: true, inferDayOrder: false },
  ],
  "build-structured": [{ format: "json", scope: "row", columns: ["id", "name"], outputName: "doc" }, { format: "xml", scope: "row", outputName: "x" }],
  "advanced-filter": [{ criteria: "id > 3; name = Ann\nid < 2" }, { criteria: "id >= 5", keepColumns: ["id", "name"] }],
};

const slice = (df: DataFrame, from: number, to: number): DataFrame => ({ ...df, rowCount: Math.max(0, Math.min(to, df.rowCount) - from), columns: df.columns.map((c) => ({ ...c, values: c.values.slice(from, to) })) });

function joined(parts: DataFrame[]): DataFrame {
  const names = parts[0].columns.map((c) => c.name);
  return { ...parts[0], rowCount: parts.reduce((n, p) => n + p.rowCount, 0), columns: names.map((name, i) => ({ ...parts[0].columns[i], values: parts.flatMap((p) => p.columns[i].values) })) };
}

describe("the steps that may run on slices of a table", () => {
  it("lists steps that exist, once each", () => {
    expect(new Set(ROW_WISE_STEP_IDS).size).toBe(ROW_WISE_STEP_IDS.length);
    for (const id of ROW_WISE_STEP_IDS) {
      expect(getTransform(id), id).toBeDefined();
      expect(isRowWise(id)).toBe(true);
      expect(CASES[id], `${id} has no case here`).toBeDefined();
      const t = getTransform(id)!;
      expect(t.multiInput, `${id} reads one table`).toBeFalsy();
      expect(t.resamplesRows, `${id} does not resample`).toBeFalsy();
      expect(t.fitsOnTrainRows, `${id} learns nothing from the rows`).toBeFalsy();
    }
    expect(isRowWise("z-score-standardization")).toBe(false);
    expect(isRowWise("parse-structured")).toBe(false);
  });

  it("takes a step for the settings that keep to one row, and not for the settings that look across rows", () => {
    for (const id of ROW_WISE_STEP_IDS) for (const params of CASES[id]) expect(isRowWise(id, params), `${id} ${JSON.stringify(params).slice(0, 80)}`).toBe(true);
    const across: [string, Record<string, unknown>][] = [
      ["phonetic-fingerprint", { mode: "cluster" }],
      ["dictionary-replace", { source: "column" }],
      ["extract-keywords", { method: "ngrams" }],
      ["extract-keywords", { method: "chi2" }],
      ["extract-keywords", { method: "rake", output: "corpus" }],
      ["tag-text", { layout: "rows" }],
      ["tokenize", { scheme: "whitespace" }],
      ["parse-values", { kind: "date" }],
      ["parse-values", { kind: "date", formats: " ; " }],
      ["parse-values", { kind: "number", onFailure: "keep" }],
      ["parse-values", { kind: "number", onFailure: "error" }],
      ["build-structured", { scope: "table" }],
      ["build-structured", { scope: "group" }],
      ["advanced-filter", { uniqueOnly: true }],
    ];
    for (const [id, params] of across) expect(isRowWise(id, params), `${id} ${JSON.stringify(params)}`).toBe(false);
  });

  for (const id of ROW_WISE_STEP_IDS) {
    it(`${id}: the slices put together are the whole table's result`, async () => {
      const df = dfFromRecords(rows);
      const transform = getTransform(id)!;
      for (const params of CASES[id]) {
        const whole = await runStepOnMainThread(transform, params, [df]);
        expect(whole, `${id} ${JSON.stringify(params)}`).not.toBeNull();
        for (const size of [1, 3, 7]) {
          const parts: DataFrame[] = [];
          for (let at = 0; at < df.rowCount; at += size) parts.push((await runStepOnMainThread(transform, params, [slice(df, at, at + size)]))!.df);
          const together = joined(parts);
          expect(together.columns.map((c) => c.name), `${id} ${JSON.stringify(params)} slices of ${size}: columns`).toEqual(whole!.df.columns.map((c) => c.name));
          expect(together.rowCount, `${id} ${JSON.stringify(params)} slices of ${size}: rows`).toBe(whole!.df.rowCount);
          together.columns.forEach((c, i) => expect(c.values, `${id} ${JSON.stringify(params)} slices of ${size}: ${c.name}`).toEqual(whole!.df.columns[i].values));
        }
      }
    });
  }
});
