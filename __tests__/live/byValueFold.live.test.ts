// Opt-in: the text steps that give each cell its answer from that cell alone (Stemming, Regex Parsing and Extraction, Text Tokenization, Text Tokens, Detect Language, Score Sentiment, String
// Phonetic Fingerprinting) fold into SQL (lib/dataHub/transform/foldByValue.ts): the step's own code is run on the column's distinct texts and the answers are joined to the rows. They give the
// table, the note and the state of the step in memory on a REAL DuckDB, and stay in memory for a column that is not text, a column the table lacks, too many distinct texts, and settings the step
// itself would refuse. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory } from "../helpers/foldParity";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const columns = [
  { name: "id", sql: "INTEGER", type: "int64" as const },
  { name: "text", sql: "VARCHAR", type: "string" as const },
  { name: "other", sql: "VARCHAR", type: "string" as const },
  { name: "num", sql: "DOUBLE", type: "float64" as const },
];
const TEXTS: (string | null)[] = [
  "Running quickly and happily", "The cats were running", "running", "", "   ", null, "Order A-12 shipped", "order a-12 SHIPPED", "no code here", "Ünïcode café ñandú and ab", "ünï",
  "It's \"quoted\" and 'single'", "line\nbreak and\ttab", "great product!!! love it", "terrible, not good at all", "I am not happy", "bonjour le monde, c'est la vie", "the quick brown fox jumps over the lazy dog",
  "hello hello hello", "Running quickly and happily", "12345", "Robert", "Rupert", "Rubin", "Ashcraft", "Tymczak", "Pfister", null, "", "abc ab abc", "ab", "[\"running\",\"cats\",\"jumped\"]", "[not json",
  "THE FOX AND THE HOUND ARE VERY GOOD!!!", "Don't be so sad.", "Hello. How are you? Fine!", "x", "日本語のテキストです", "Это русский текст для проверки",
];
const rows = (texts: (string | null)[]): CellValue[][] => texts.map((v, i) => [i + 1, v, i % 3 === 0 ? null : texts[(i * 7) % texts.length], i % 4 === 0 ? null : i / 4]);

describe.skipIf(!DUCKDB_ENABLED)("the text steps that read each cell on its own fold into SQL", { timeout: 300_000 }, () => {
  it("Stemming: both algorithms and output formats, a JSON list in a cell, empty and missing cells, what it learned", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows(TEXTS));
    for (const algorithm of ["porter", "simple"]) for (const outputFormat of ["joined", "array-json"]) {
      await equalFold(engine, t, "stem", { column: "text", algorithm, outputFormat }, `${algorithm} ${outputFormat}`, { notes: true, state: true });
      await equalFold(engine, t, "stem", { column: "other", algorithm, outputFormat }, `other ${algorithm} ${outputFormat}`, { notes: true, state: true });
    }
    await equalFold(engine, t, "stem", { column: "text" }, "the defaults", { notes: true, state: true });
  });

  it("Regex extraction: every group, flags, an optional group, replacing a column, removing the source, the cells that do not match", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows(TEXTS));
    for (const params of [
      { column: "text", pattern: "([A-Z])-(\\d+)", flags: "i", groupIndex: 2, newColumnName: "num part" },
      { column: "text", pattern: "([A-Z])-(\\d+)", flags: "i", groupIndex: 1, newColumnName: "letter" },
      { column: "text", pattern: "([A-Z])-(\\d+)", flags: "", groupIndex: 0, newColumnName: "code" },
      { column: "text", pattern: "ab(c)?", flags: "", groupIndex: 1, newColumnName: "opt" },
      { column: "text", pattern: "(\\w+)", flags: "g", groupIndex: 1, newColumnName: "first word" },
      { column: "text", pattern: "^(\\p{Lu}\\p{L}+)", flags: "u", groupIndex: 1, newColumnName: "capital" },
      { column: "text", pattern: "(\\w+)$", flags: "m", groupIndex: 1 },
      { column: "text", pattern: "(\\w+)", flags: "i", groupIndex: 1, newColumnName: "text" },
      { column: "text", pattern: "(\\w+)", flags: "i", groupIndex: 1, newColumnName: "text", removeOriginal: true },
      { column: "text", pattern: "(\\w+)", flags: "i", groupIndex: 1, newColumnName: "kept", removeOriginal: true },
      { column: "text", pattern: "(\\w+)", flags: "i", groupIndex: 1, newColumnName: "other" },
      { column: "other", pattern: "nothing like this (\\d)", flags: "", groupIndex: 1, newColumnName: "none" },
    ]) await equalFold(engine, t, "regex-extract", params, JSON.stringify(params), { notes: true, state: true });
  });

  it("Regex extraction stays in memory for a pattern it would refuse, a group that is not there, a column that is not text or not there", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows(TEXTS));
    await staysInMemory(engine, t, "regex-extract", { column: "text", pattern: "([A-Z", flags: "", groupIndex: 1 }, "invalid pattern");
    await staysInMemory(engine, t, "regex-extract", { column: "text", pattern: "(a)", flags: "", groupIndex: 3 }, "no such group");
    await staysInMemory(engine, t, "regex-extract", { column: "text", pattern: "", flags: "", groupIndex: 0 }, "no pattern");
    await staysInMemory(engine, t, "regex-extract", { column: "num", pattern: "(\\d)", flags: "", groupIndex: 1 }, "a number column");
    await staysInMemory(engine, t, "regex-extract", { column: "nope", pattern: "(\\d)", flags: "", groupIndex: 1 }, "a column the table lacks");
    await staysInMemory(engine, t, "regex-extract", { column: ["text"], pattern: "(\\d)", flags: "", groupIndex: 1 }, "the column as a list");
  });

  it("Tokenization: the three schemes, a small vocabulary, a short sequence, removing the source, the vocabulary it learned", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows(TEXTS));
    for (const params of [
      { column: "text", scheme: "whitespace", vocabSize: 10, sequenceLength: 6 },
      { column: "text", scheme: "whitespace", vocabSize: 8192, sequenceLength: 128 },
      { column: "text", scheme: "wordpiece-hashing", vocabSize: 50, sequenceLength: 8, newColumnName: "ids" },
      { column: "text", scheme: "character", vocabSize: 100, sequenceLength: 12, newColumnName: "chars", removeOriginal: true },
      { column: "other", scheme: "whitespace", vocabSize: 12, sequenceLength: 4, newColumnName: "o tokens" },
      { column: "text", scheme: "whitespace", vocabSize: 10, sequenceLength: 6, newColumnName: "text", removeOriginal: true },
    ]) await equalFold(engine, t, "tokenize", params, JSON.stringify(params), { notes: true, state: true });
    await staysInMemory(engine, t, "tokenize", { column: "text", scheme: "whitespace", vocabSize: 10, sequenceLength: 6, newColumnName: "other" }, "a name a column has");
    await staysInMemory(engine, t, "tokenize", { column: "num", scheme: "whitespace", vocabSize: 10, sequenceLength: 6 }, "a number column");
  });

  it("Text tokens, language and sentiment: the columns they add, replacing one of the same name, the counts in their notes", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows(TEXTS));
    for (const params of [
      { column: "text" },
      { column: "text", language: "en", lowercase: true, removeNumbers: true, minLength: 3, stem: true, outputName: "words" },
      { column: "text", language: "none", lowercase: false, customStopwords: "the, and", outputName: "other" },
      { column: "other", language: "fr", locale: "ja", outputName: "text" },
    ]) await equalFold(engine, t, "text-tokens", params, JSON.stringify(params), { notes: true, state: true });
    for (const params of [{ column: "text" }, { column: "other", outputName: "lang" }, { column: "text", outputName: "other" }]) await equalFold(engine, t, "detect-language", params, JSON.stringify(params), { notes: true, state: true });
    for (const params of [{ column: "text" }, { column: "text", positiveAbove: 0.5, negativeBelow: -0.5, outputName: "mood" }, { column: "other", outputName: "text" }]) {
      await equalFold(engine, t, "score-sentiment", params, JSON.stringify(params), { notes: true, state: true });
    }
    await staysInMemory(engine, t, "score-sentiment", { column: "num" }, "a number column");
    await staysInMemory(engine, t, "detect-language", { column: "" }, "no column");
  });

  it("Phonetic fingerprinting: a code beside each text column, every text column or the ones named; the clustering mode stays in memory", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows(TEXTS));
    for (const params of [
      { algorithm: "soundex", mode: "add-column" },
      { algorithm: "metaphone", mode: "add-column", columns: ["text"] },
      { algorithm: "soundex", mode: "add-column", columns: ["other", "num"] },
    ]) await equalFold(engine, t, "phonetic-fingerprint", params, JSON.stringify(params), { notes: true, state: true });
    await staysInMemory(engine, t, "phonetic-fingerprint", { algorithm: "soundex", mode: "cluster" }, "cluster mode");
    const clash = await foldTable(engine, [{ name: "name", sql: "VARCHAR", type: "string" as const }, { name: "name_soundex", sql: "VARCHAR", type: "string" as const }], [["Robert", "x"]]);
    await staysInMemory(engine, clash, "phonetic-fingerprint", { algorithm: "soundex", mode: "add-column" }, "a column of the new name");
    // a type the page also reads as text, which the fold does not know to read the same way
    const odd = await foldTable(engine, [{ name: "name", sql: "VARCHAR", type: "string" as const }, { name: "key", sql: "UUID", type: "string" as const }], [["Robert", "00000000-0000-0000-0000-000000000001"]]);
    await staysInMemory(engine, odd, "phonetic-fingerprint", { algorithm: "soundex", mode: "add-column" }, "a UUID column");
    // a column the query's own names would clash with
    const named = await foldTable(engine, [{ name: "_rn", sql: "VARCHAR", type: "string" as const }, { name: "text", sql: "VARCHAR", type: "string" as const }], [["a", "running"]]);
    await staysInMemory(engine, named, "stem", { column: "text" }, "a column called _rn");
  });

  it("Spell-check against a list: values and words, a typed list or a column, each distance, a report column, columns that are not text, a list with nothing in it", async () => {
    const engine = await realEngine();
    const dictColumns = [{ name: "id", sql: "INTEGER", type: "int64" as const }, { name: "item", sql: "VARCHAR", type: "string" as const }, { name: "good", sql: "VARCHAR", type: "string" as const }, { name: "num", sql: "DOUBLE", type: "float64" as const }];
    const items: (string | null)[] = [
      "Ofice Chair", "office chair", "OFFICE CHAIR", "Standing Dsk", "monitor arm", "Monitr Arm", "Keybord", "great ofice chair for new yrk", "Laptop Stnd", "Nw York", "los angles", "xyz", "", "  ", null, "Office  Chair",
      "Chair2", "Ofice Chair", "ofice chair", "Lapto Stand", "Standing Desk", "MONITR ARM", "new  york city", "San Fransisco", "san francisco", " Keyboard ", "Keyboards", "iPhone", "Iphone", "iphne", "Ünï Chair", "Chaír", "Cha", "Desk", "Dsk",
    ];
    const good: (string | null)[] = ["Office Chair", "Standing Desk", "Monitor Arm", "Laptop Stand", "keyboard", "Office Chair", "Standing Desk", " Monitor Arm ", "Keyboard", "New York", "Office Chair", "Laptop Stand", "iPhone", null, "", "Keyboard", "Monitor Arm"];
    // the last rows end the cycle with a value seen once (San Francisco) and one seen twice only when the padded copy is trimmed to the plain one (Los Angeles)
    const tail: (string | null)[] = ["San Francisco", "Los Angeles", "\u00a0Los Angeles\t", "iPhone"];
    const t = await foldTable(engine, dictColumns, items.map((v, i) => [i + 1, v, i >= items.length - tail.length ? tail[i - (items.length - tail.length)] : good[i % good.length], i / 3]));
    const typed = "Office Chair\nStanding Desk\nMonitor Arm\nLaptop Stand\nKeyboard\nNew York\nLos Angeles\nSan Francisco\niPhone\n  \nOffice Chair\nDesk";
    for (const params of [
      { columns: ["item"], source: "list", dictionary: typed },
      { columns: ["item"], source: "list", dictionary: typed, maxDistance: 2, reportColumn: "fixes" },
      { columns: ["item"], source: "list", dictionary: typed, maxDistance: 3, level: "word", minWordLength: 3, reportColumn: "what changed" },
      { columns: ["item", "good"], source: "list", dictionary: typed, level: "word", reportColumn: "fixes" },
      { columns: ["item", "good", "num", "nope"], source: "list", dictionary: typed, level: "value", reportColumn: "fixes" },
      { columns: ["item"], source: "column", dictionaryColumn: "good", minCount: 2 },
      { columns: ["item"], source: "column", dictionaryColumn: "good" },
      { columns: ["item"], source: "column", dictionaryColumn: ["good"], minCount: 1, maxDistance: 2, reportColumn: "fixes" },
      { columns: ["item"], source: "column", dictionaryColumn: "good", minCount: 2, level: "word", minWordLength: 2 },
      { columns: ["item", "good"], source: "column", dictionaryColumn: "good", minCount: 3, reportColumn: "fixes" },
      { columns: ["num"], source: "list", dictionary: typed, reportColumn: "fixes" },
      { columns: ["item"], source: "list", dictionary: "--- ---", level: "word", reportColumn: "fixes" },
      { columns: ["item"], source: "column", dictionaryColumn: "good", minCount: 100 },
    ]) await equalFold(engine, t, "dictionary-replace", params, JSON.stringify(params), { notes: true, state: true });
    // a type the page also reads as text, which the fold does not know to read the same way
    const odd = await foldTable(engine, [{ name: "item", sql: "VARCHAR", type: "string" as const }, { name: "key", sql: "UUID", type: "string" as const }], [["Robrt", "00000000-0000-0000-0000-000000000001"]]);
    await staysInMemory(engine, odd, "dictionary-replace", { columns: ["item", "key"], source: "list", dictionary: "Robert" }, "a UUID column among the ones to check");
    await staysInMemory(engine, t, "dictionary-replace", { columns: ["item"], source: "column", dictionaryColumn: "num" }, "a list column that is not text");
    await staysInMemory(engine, t, "dictionary-replace", { columns: ["item"], source: "column", dictionaryColumn: "nope" }, "a list column the table lacks");
    await staysInMemory(engine, t, "dictionary-replace", { columns: ["item"], source: "list", dictionary: typed, reportColumn: "good" }, "a report column of a name a column has");
    await staysInMemory(engine, t, "dictionary-replace", { columns: [], source: "list", dictionary: typed }, "no columns");
    await staysInMemory(engine, t, "dictionary-replace", { columns: ["item"], source: "list", dictionary: "" }, "no list");
    await staysInMemory(engine, t, "dictionary-replace", { columns: ["item"], source: "list", dictionary: "\n \n" }, "a list of blank lines");
  });

  it("Keywords and tags: RAKE phrases for each text, entities, parts of speech and a dictionary as columns; the other methods and the row layout stay in memory", async () => {
    const engine = await realEngine();
    const notes: (string | null)[] = [
      "Jane Wilson visited Paris on 5 March 2024 and paid $12.50 to Acme Corp", "Email ann@example.org or visit https://example.com/a?b=1 today", "Call +1 555 123 4567 about 15% off", "The quick brown fox jumps over the lazy dog in London",
      "", "   ", null, "Machine learning models need clean data; clean data makes machine learning faster.", "Jane Wilson visited Paris on 5 March 2024 and paid $12.50 to Acme Corp", "london fox", "Ünïcode café in Zürich", "x", "the and of", null, "Bob Smith works at Acme Corp in Berlin since 2019-01-02 at 10:30",
    ];
    const t = await foldTable(engine, columns, notes.map((v, i) => [i + 1, v, i % 2 === 0 ? null : notes[(i * 3) % notes.length], i / 2]));
    for (const params of [
      { column: "text", method: "rake", output: "rows" },
      { column: "text" },
      { column: "other", top: 1, outputName: "kw" },
      { column: "text", language: "de", top: 2 },
      { column: "text", language: "none", top: 50, outputName: "other" },
      { column: "text", outputName: "" },
    ]) await equalFold(engine, t, "extract-keywords", params, JSON.stringify(params), { notes: true, state: true });
    for (const params of [
      { column: "text", method: "ngrams" },
      { column: "text", method: "rake", output: "corpus" },
      { column: "text", method: "chi2", classColumn: "other" },
      { column: "num" },
      { column: "nope" },
      { column: "" },
    ]) await staysInMemory(engine, t, "extract-keywords", params, JSON.stringify(params));
    for (const params of [
      { column: "text", operation: "entities" },
      { column: "text" },
      { column: "other", operation: "entities", entityTypes: "person, org,MONEY", outputName: "found" },
      { column: "text", operation: "pos" },
      { column: "text", operation: "pos", outputName: "other" },
      { column: "other", operation: "dictionary", dictionary: "fox = ANIMAL\nlondon = CITY\nclean data = TOPIC" },
      { column: "text", operation: "dictionary", dictionary: "Fox = ANIMAL\nlondon = CITY", matchCase: true, outputName: "text" },
    ]) await equalFold(engine, t, "tag-text", params, JSON.stringify(params), { notes: true, state: true });
    for (const params of [
      { column: "text", operation: "entities", layout: "rows" },
      { column: "text", operation: "entities", entityTypes: "CAT" },
      { column: "text", operation: "dictionary", dictionary: "" },
      { column: "num", operation: "entities" },
      { column: "nope", operation: "pos" },
    ]) await staysInMemory(engine, t, "tag-text", params, JSON.stringify(params));
  });

  it("works on an empty table and a table of empty cells, and stays in memory above 20,000 distinct texts", async () => {
    const engine = await realEngine();
    const none = await foldTable(engine, columns, []);
    await equalFold(engine, none, "stem", { column: "text" }, "no rows", { notes: true, state: true });
    await equalFold(engine, none, "regex-extract", { column: "text", pattern: "(a)", flags: "", groupIndex: 1 }, "no rows, regex", { notes: true, state: true });
    await equalFold(engine, none, "text-tokens", { column: "text" }, "no rows, tokens", { notes: true, state: true });
    const empty = await foldTable(engine, columns, rows([null, null, "", null]));
    await equalFold(engine, empty, "score-sentiment", { column: "text" }, "empty cells", { notes: true, state: true });
    await equalFold(engine, empty, "tokenize", { column: "text", scheme: "whitespace", vocabSize: 10, sequenceLength: 3 }, "empty cells, tokenize", { notes: true, state: true });
    const many = await foldTable(engine, columns, rows(Array.from({ length: 20_001 }, (_, i) => `word${i}`)));
    await staysInMemory(engine, many, "stem", { column: "text" }, "20,001 distinct texts");
    const ok = await foldTable(engine, columns, rows(Array.from({ length: 20_000 }, (_, i) => `word${i}ing`)));
    await equalFold(engine, ok, "stem", { column: "text" }, "20,000 distinct texts", { notes: true, state: true });
  });

  it("agrees with the step on random texts", async () => {
    const engine = await realEngine();
    let seed = 20261212;
    const next = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
    const pieces = ["running", "Cats", "a-1", "B-22", " ", "  ", "good", "not", "!", "é", "ab", "abc", "12", ".", "the", "\t", "'", "ing", "ed", "ly"];
    for (let round = 0; round < 4; round++) {
      const texts = Array.from({ length: 120 }, () => (next() < 0.1 ? null : Array.from({ length: Math.floor(next() * 6) }, () => pieces[Math.floor(next() * pieces.length)]).join(next() < 0.5 ? " " : "")));
      const t = await foldTable(engine, columns, rows(texts));
      await equalFold(engine, t, "stem", { column: "text", algorithm: round % 2 ? "simple" : "porter", outputFormat: round > 1 ? "array-json" : "joined" }, `stem round ${round}`, { notes: true, state: true });
      await equalFold(engine, t, "regex-extract", { column: "text", pattern: "([A-Za-z])-(\\d+)|(ab)", flags: "i", groupIndex: 1 + (round % 3) }, `regex round ${round}`, { notes: true, state: true });
      await equalFold(engine, t, "tokenize", { column: "text", scheme: round % 2 ? "whitespace" : "wordpiece-hashing", vocabSize: 16, sequenceLength: 5 }, `tokenize round ${round}`, { notes: true, state: true });
      await equalFold(engine, t, "score-sentiment", { column: "text" }, `sentiment round ${round}`, { notes: true, state: true });
      await equalFold(engine, t, "text-tokens", { column: "text", language: "en", stem: round % 2 === 0 }, `tokens round ${round}`, { notes: true, state: true });
    }
  });
});
