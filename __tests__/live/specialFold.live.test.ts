// Opt-in: Geo Calculate (distance, bearing and Web Mercator), Hashing Encoding, the two random resamplers, Normalize Values Within a Delimited Cell and Stopword Removal fold into SQL (lib/dataHub/transform/foldSpecial.ts) and give the table, the
// notes and what they learned of the steps in memory, on a REAL DuckDB. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory, type ColumnSpec } from "../helpers/foldParity";
import type { CellValue } from "../../lib/ml/preprocessing/types";

describe.skipIf(!DUCKDB_ENABLED)("geo, hashing, the random resamplers and two text steps fold into SQL", { timeout: 300_000 }, () => {
  it("measures distance and bearing, and projects to Web Mercator", async () => {
    const engine = await realEngine();
    const columns: ColumnSpec[] = [
      { name: "name", sql: "VARCHAR", type: "string" },
      { name: "lat", sql: "DOUBLE", type: "float64" },
      { name: "lon", sql: "DOUBLE", type: "float64" },
      { name: "lat2", sql: "DOUBLE", type: "float64" },
      { name: "lon2", sql: "DOUBLE", type: "float64" },
      { name: "k", sql: "INTEGER", type: "int64" },
    ];
    const rows: CellValue[][] = [
      ["London", 51.5074, -0.1278, 48.8566, 2.3522, 1],
      ["Sydney", -33.8688, 151.2093, 35.6762, 139.6503, 2],
      ["Pole", 90, 0, -90, 180, 3],
      ["Same", 10, 10, 10, 10, 4],
      ["Antipode", 12.5, 45, -12.5, -135, 5],
      ["Nowhere", null, 20, 1, 1, 6],
      ["TooHigh", 91, 20, 1, 1, 7],
      ["NaN", Number.NaN, 20, 1, 1, 8],
      ["Far", 40, 181, 41, 2, 9],
      ["NoSecond", 12, 13, null, 5, 10],
      ["Big", 85.1, 33, 120, 400, 11],
      ["Equator", 0, -179.99, 0, 179.99, 12],
    ];
    const t = await foldTable(engine, columns, rows);
    const place = { latColumn: "lat", lonColumn: "lon" };
    for (const params of [
      { operation: "distance", ...place, lat2Column: "lat2", lon2Column: "lon2" },
      { operation: "distance", ...place, lat2Column: "lat2", lon2Column: "lon2", unit: "mi" },
      { operation: "distance", ...place, lat2Column: "lat2", lon2Column: "lon2", unit: "m", outputName: "metres" },
      { operation: "distance", ...place, lat2Column: "lat2", lon2Column: "lon2", unit: "nmi" },
      { operation: "distance", ...place, fixedLat: 51.5, fixedLon: -0.12 },
      { operation: "distance", ...place, fixedLat: "40.7", fixedLon: "-74" , unit: "mi" },
      { operation: "distance", ...place },
      { operation: "distance", ...place, outputName: "lat" },
      { operation: "bearing", ...place, lat2Column: "lat2", lon2Column: "lon2" },
      { operation: "bearing", ...place, fixedLat: 0, fixedLon: 0, outputName: "heading" },
      { operation: "mercator", ...place },
      { operation: "mercator", ...place, outputName: "m" },
      { operation: "mercator", direction: "inverse", latColumn: "lat2", lonColumn: "lon2" },
      { operation: "mercator", direction: "inverse", latColumn: "k", lonColumn: "lon", outputName: "w" },
    ]) await equalFold(engine, t, "geo-calculate", params, `geo ${JSON.stringify(params)}`, { notes: true });
    await staysInMemory(engine, t, "geo-calculate", { operation: "geohash", ...place }, "an operation that is not folded");
    await staysInMemory(engine, t, "geo-calculate", { operation: "distance", latColumn: "name", lonColumn: "lon", fixedLat: 1, fixedLon: 1 }, "a latitude that is text");
    await staysInMemory(engine, t, "geo-calculate", { operation: "distance", ...place, lat2Column: "nothing", lon2Column: "lon2" }, "a second place that is not in the table");
  });

  it("hashes categories into bins", async () => {
    const engine = await realEngine();
    const columns: ColumnSpec[] = [
      { name: "city", sql: "VARCHAR", type: "string" },
      { name: "flag", sql: "BOOLEAN", type: "boolean" },
      { name: "n", sql: "INTEGER", type: "int64" },
      { name: "note", sql: "VARCHAR", type: "string" },
    ];
    const cities = ["Paris", "London", "", " ", "a'b", "UPPER lower 123", "x".repeat(40), "Zürich".replace("ü", "u"), "tab\there", "0", "true", "New York, NY"];
    const rows: CellValue[][] = Array.from({ length: 36 }, (_, i) => [i % 7 === 0 ? null : cities[i % cities.length], i % 5 === 0 ? null : i % 2 === 0, i, i % 4 === 0 ? null : `note ${i * 37}`]);
    const t = await foldTable(engine, columns, rows);
    for (const params of [
      { numBits: 4 },
      { numBits: 6, columns: ["city"] },
      { numBits: 8, columns: ["flag", "note"] },
      { numBits: 5, columns: ["city", "missing"] },
      { numBits: 4, columns: [] },
    ]) await equalFold(engine, t, "hashing-encode", params, `hash ${JSON.stringify(params)}`, { notes: true });
    await staysInMemory(engine, t, "hashing-encode", { numBits: 9 }, "more than 8 bits");
    await staysInMemory(engine, t, "hashing-encode", { numBits: 4, columns: ["n"] }, "a column of numbers");
    const accents = await foldTable(engine, [{ name: "w", sql: "VARCHAR", type: "string" }], [["café"], ["naïve"]]);
    await staysInMemory(engine, accents, "hashing-encode", { numBits: 4 }, "text that is not plain ASCII");
  });

  it("draws rows at random for the resamplers, as the steps do", async () => {
    const engine = await realEngine();
    const columns: ColumnSpec[] = [
      { name: "id", sql: "INTEGER", type: "int64" },
      { name: "y", sql: "VARCHAR", type: "string" },
      { name: "b", sql: "BOOLEAN", type: "boolean" },
      { name: "k", sql: "INTEGER", type: "int64" },
      { name: "v", sql: "DOUBLE", type: "float64" },
    ];
    const classes = ["a", "a", "b", "a", "c", "a", "a", "b", "a", "a", null, "a"];
    const rows: CellValue[][] = Array.from({ length: 60 }, (_, i) => [i, classes[i % classes.length], i % 9 === 0 ? null : i % 4 !== 0, (i * 7) % 4, i / 4]);
    const t = await foldTable(engine, columns, rows);
    for (const id of ["random-undersample", "random-oversample"]) {
      for (const params of [
        { _targetColumn: "y" },
        { _targetColumn: "y", targetRatio: 0.5, randomSeed: 7 },
        { _targetColumn: "y", targetRatio: 0.2, randomSeed: 123 },
        { _targetColumn: "b", randomSeed: 3 },
        { _targetColumn: "k", randomSeed: 5, targetRatio: 0.8 },
        {},
        { _targetColumn: "nothing" },
      ]) await equalFold(engine, t, id, params, `${id} ${JSON.stringify(params)}`, { notes: true, state: true });
      await staysInMemory(engine, t, id, { _targetColumn: "v" }, `${id}: a target of decimals`);
    }
    const split = await foldTable(engine, [{ name: "y", sql: "VARCHAR", type: "string" }, { name: "split", sql: "VARCHAR", type: "string" }], [["a", "train"], ["b", "test"]]);
    await staysInMemory(engine, split, "random-undersample", { _targetColumn: "y" }, "a table with a split column");
    // a class that is the only one in the table: nothing to even out
    const single = await foldTable(engine, [{ name: "y", sql: "VARCHAR", type: "string" }], [["a"], ["a"], ["a"]]);
    await equalFold(engine, single, "random-oversample", { _targetColumn: "y" }, "one class, over-sampling", { notes: true, state: true });
    await equalFold(engine, single, "random-undersample", { _targetColumn: "y" }, "one class, under-sampling", { notes: true, state: true });
  });

  it("normalizes the words inside a delimited cell", async () => {
    const engine = await realEngine();
    const columns: ColumnSpec[] = [
      { name: "fuel", sql: "VARCHAR", type: "string" },
      { name: "n", sql: "INTEGER", type: "int64" },
    ];
    const cells: (string | null)[] = [
      "gas, gasoline", "Gasoline", "DIESEL;gas", "diesel,  Diesel , bio", null, "", " , ,", "petrol,petrol,PETROL", "a,b,,c", "Gas", "  GASOLINE  ", "x, gas, y, gasoline, x",
      "tab\tgas", "it's, gas", "mixed Case, GAS", "a | b", "only,unmapped,words", "gas,,,", ",gas",
    ];
    const t = await foldTable(engine, columns, cells.map((c, i) => [c, i]));
    const mappings = [
      { fromValues: ["gas", "gasoline", "petrol"], toValue: "Gasoline" },
      { fromValues: ["Diesel", " bio "], toValue: "Diesel" },
    ];
    for (const params of [
      { column: "fuel", mappings },
      { column: "fuel", mappings, delimiter: ",", outputDelimiter: " / " },
      { column: "fuel", mappings, delimiter: ";", outputDelimiter: ";" },
      { column: "fuel", mappings, unmappedBehavior: "drop_token" },
      { column: "fuel", mappings, unmappedBehavior: "drop_token", dedupe: false },
      { column: "fuel", mappings, dedupe: false, outputDelimiter: "|" },
      { column: "fuel", mappings, delimiter: "", outputDelimiter: "" },
      { column: "fuel", mappings: [] },
      { column: "fuel", mappings: [{ fromValues: ["a"], toValue: "" }, { fromValues: ["b", "A"], toValue: "B" }] },
      { column: "fuel", mappings: [{ fromValues: ["gas"], toValue: "1" }], delimiter: ", ", outputDelimiter: "+" },
    ]) await equalFold(engine, t, "normalize-delimited-tokens", params, `normalize ${JSON.stringify(params)}`, { notes: true, state: true });
    await staysInMemory(engine, t, "normalize-delimited-tokens", { column: "n", mappings }, "a column of numbers");
    await staysInMemory(engine, t, "normalize-delimited-tokens", { column: "nothing", mappings }, "a column that is not in the table");
    await staysInMemory(engine, t, "normalize-delimited-tokens", { column: "fuel", mappings: [{ toValue: "x" }] }, "a mapping with nothing to map from");
    await staysInMemory(engine, t, "normalize-delimited-tokens", { column: "fuel", mappings: [{ fromValues: ["a"] }] }, "a mapping to nothing");
    const accents = await foldTable(engine, [{ name: "fuel", sql: "VARCHAR", type: "string" }], [["café, gas"], ["gas"]]);
    await staysInMemory(engine, accents, "normalize-delimited-tokens", { column: "fuel", mappings }, "text that is not plain ASCII");
    const members = await foldTable(engine, [{ name: "fuel", sql: "VARCHAR", type: "string" }], [["gas, constructor"], ["gas"]]);
    await staysInMemory(engine, members, "normalize-delimited-tokens", { column: "fuel", mappings }, "a word the step finds among an object's own members");
  });

  it("removes the stopwords from text", async () => {
    const engine = await realEngine();
    const columns: ColumnSpec[] = [
      { name: "text", sql: "VARCHAR", type: "string" },
      { name: "n", sql: "INTEGER", type: "int64" },
    ];
    const cells: (string | null)[] = [
      "The quick brown fox jumps over the lazy dog", "  leading and   trailing  ", null, "", "   ", "THE AND OF", "It's not what you think, isn't it?", "don't stop", "one\ttwo\nthree\r\nfour", "Said \"hello\" to a\\b",
      "customword and other", "x", "the", "Hello, World!", "I'll be there", "tab\x0bvertical the",
    ];
    const t = await foldTable(engine, columns, cells.map((c, i) => [c, i]));
    for (const params of [
      { column: "text" },
      { column: "text", outputFormat: "array-json" },
      { column: "text", customStopwords: ["customword", "QUICK"] },
      { column: "text", customStopwords: ["customword"], outputFormat: "array-json" },
      { column: "text", customStopwords: [] },
      { column: "text", customStopwords: "xyz" },
      { column: "text", outputFormat: "joined", language: "english" },
    ]) await equalFold(engine, t, "remove-stopwords", params, `stopwords ${JSON.stringify(params)}`, { notes: true, state: true });
    await staysInMemory(engine, t, "remove-stopwords", { column: "n" }, "a column of numbers");
    await staysInMemory(engine, t, "remove-stopwords", { column: "nothing" }, "a column that is not in the table");
    const lists = await foldTable(engine, [{ name: "text", sql: "VARCHAR", type: "string" }], [["the cat"], ['["the","cat"]']]);
    await staysInMemory(engine, lists, "remove-stopwords", { column: "text" }, "a cell that is already a list written as JSON");
    const accents = await foldTable(engine, [{ name: "text", sql: "VARCHAR", type: "string" }], [["the café"], ["a thé"]]);
    await staysInMemory(engine, accents, "remove-stopwords", { column: "text" }, "text that is not plain ASCII");
    const control = await foldTable(engine, [{ name: "text", sql: "VARCHAR", type: "string" }], [["the cat\x01s"], ["a dog"]]);
    await equalFold(engine, control, "remove-stopwords", { column: "text" }, "a control character, joined", { notes: true, state: true });
    await staysInMemory(engine, control, "remove-stopwords", { column: "text", outputFormat: "array-json" }, "a control character that JSON writes");
  });
});
