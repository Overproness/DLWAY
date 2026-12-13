// Opt-in: the steps the graph hands to a worker (`workerRequired`) and the resamplers (lib/dataHub/transform/foldReport.ts, D-62): Cluster distance features, TF-IDF, Fuzzy string clustering, Mel
// spectrogram, SMOTE, SMOTE-ENN, SMOTE-Tomek, NearMiss and Data valuation. They are plain code the page can run, only heavy, so each folds when the table is small enough to run in the page (`inPage`)
// and runs the step's OWN code: the table, the note and the state must equal the step's in memory on a REAL DuckDB; above the bound the step stays in memory, where the graph hands it to a worker.
// Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, expect, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, sameFrame, staysInMemory, step, type ColumnSpec } from "../helpers/foldParity";
import { foldTypedStep } from "../../lib/dataHub/transform/compileTypedSql";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const text = (name: string): ColumnSpec => ({ name, sql: "VARCHAR", type: "string" });
const whole = (name: string): ColumnSpec => ({ name, sql: "INTEGER", type: "int64" });
const real = (name: string): ColumnSpec => ({ name, sql: "DOUBLE", type: "float64" });

function stream(seed: number): () => number {
  let s = seed;
  return () => ((s = (Math.imul(1103515245, s) + 12345) & 0x7fffffff) / 0x7fffffff);
}
const round = (v: number, digits = 3): number => Math.round(v * 10 ** digits) / 10 ** digits;

/** Features of two classes (the minority about a quarter), an empty cell here and there, and a column of notes the steps must leave alone. */
function labelled(n: number, withSplit: boolean): { spec: ColumnSpec[]; rows: CellValue[][] } {
  const next = stream(11 + n);
  // the id is a decimal column: SMOTE takes every number column for a feature, and would give a whole-number one a fraction (which a fold does not write, below)
  const spec = [real("id"), real("a"), real("b"), real("c"), text("y"), text("note"), ...(withSplit ? [text("split")] : [])];
  const rows = Array.from({ length: n }, (_, i): CellValue[] => {
    const minority = next() < 0.25;
    const shift = minority ? 2.5 : 0;
    const row: CellValue[] = [i, round(next() * 4 + shift), i % 17 === 5 ? null : round(next() * 3 - shift), round(next() * 2), minority ? "m" : "M", `n${i % 5}`];
    if (withSplit) row.push(i % 10 < 6 ? "train" : i % 10 < 8 ? "val" : "test");
    return row;
  });
  return { spec, rows };
}

describe.skipIf(!DUCKDB_ENABLED)("the steps the graph hands to a worker fold on a table small enough for the page, and the resamplers with them", { timeout: 600_000 }, () => {
  it("Cluster distance features: a distance to each centre and a label as the last columns, learned from the train rows and kept as the state", async () => {
    const engine = await realEngine();
    const { spec, rows } = labelled(300, false);
    const t = await foldTable(engine, spec, rows);
    const out = await equalFold(engine, t, "cluster-features", { columns: ["a", "b"], k: 3, maxIter: 50, randomSeed: 7 }, "two columns, three clusters", { notes: true, state: true });
    expect(out.sql!.columns.map((c) => c.name)).toEqual(["id", "a", "b", "c", "y", "note", "cluster_dist_0", "cluster_dist_1", "cluster_dist_2", "cluster_label"]);
    await equalFold(engine, t, "cluster-features", { k: 4 }, "every number column", { notes: true, state: true });
    // rows marked train are what it learns from, and it is applied to all of them
    const split = labelled(300, true);
    const s = await foldTable(engine, split.spec, split.rows);
    const train = await equalFold(engine, s, "cluster-features", { columns: ["a", "b", "c"], k: 3 }, "learned from the train rows", { notes: true, state: true });
    expect(train.folded!.notes![0]).toMatch(/^Fitted on the 180 train rows \(of 300\)/);
    // the state, applied to another table that has its columns
    const other = await foldTable(engine, spec, labelled(40, false).rows);
    const memory = getTransform("cluster-features")!.transform(other.df, { columns: ["a", "b"], k: 3 } as never, out.folded!.state as never);
    const applied = await foldTypedStep(step("cluster-features", { columns: ["a", "b"], k: 3 }), `SELECT * FROM ${other.name}`, engine, out.folded!.state);
    expect(applied, "applied folds").toBeTruthy();
    sameFrame("applied", await engine.query(applied!.sql), memory.df);
    // a table that lacks a column the state names stays in memory
    const lacking = await foldTable(engine, spec.filter((c) => c.name !== "b"), labelled(40, false).rows.map((r) => r.filter((_, i) => i !== 2)));
    expect(await foldTypedStep(step("cluster-features", { columns: ["a", "b"], k: 3 }), `SELECT * FROM ${lacking.name}`, engine, out.folded!.state)).toBeNull();
    // the report holds a distance for each cluster and a label for each row: 20,000 rows at 8 clusters are 200,000 values, and one more row is not
    const exact = await foldTable(engine, [whole("id"), real("a")], Array.from({ length: 20_000 }, (_, i): CellValue[] => [i, (i * 37) % 101]));
    const atLimit = await foldTypedStep(step("cluster-features", { columns: ["a"], k: 8, maxIter: 5 }), `SELECT * FROM ${exact.name}`, engine);
    expect(atLimit, "20,000 rows at 8 clusters").toBeTruthy();
    await engine.query(`INSERT INTO ${exact.name} VALUES (20000, 5)`);
    await staysInMemory(engine, exact, "cluster-features", { columns: ["a"], k: 8, maxIter: 5 }, "20,001 rows at 8 clusters");
    await staysInMemory(engine, t, "cluster-features", { columns: ["a", "b"], k: 3000 }, "more clusters than the page runs on this table");
  });

  it("TF-IDF: the text column is replaced by a column for each term, the vocabulary learned from the train rows is the state", async () => {
    const engine = await realEngine();
    const next = stream(3);
    const vocab = Array.from({ length: 40 }, (_, i) => `term${i.toString(36)}`);
    const doc = () => Array.from({ length: 6 }, () => vocab[Math.floor(next() * next() * vocab.length)]).join(" ");
    const spec = [whole("id"), text("doc"), text("tag"), text("split")];
    const rows: CellValue[][] = Array.from({ length: 60 }, (_, i) => [i, i % 11 === 4 ? null : doc(), `t${i % 3}`, i % 10 < 6 ? "train" : "val"]);
    const t = await foldTable(engine, spec, rows);
    const out = await equalFold(engine, t, "tfidf-vectorize", { column: "doc", maxFeatures: 25 }, "25 terms, learned from the train rows", { notes: true, state: true });
    expect(out.sql!.columns.map((c) => c.name).slice(0, 3)).toEqual(["id", "tag", "split"]);
    expect(out.sql!.columns.length).toBe(3 + 25);
    const plain = await foldTable(engine, spec.slice(0, 3), rows.map((r) => r.slice(0, 3)));
    await equalFold(engine, plain, "tfidf-vectorize", { column: "doc", maxFeatures: 30, sublinearTf: false, norm: "none", outputPrefix: "w" }, "no scaling, no damping, another prefix", { notes: true, state: true });
    await equalFold(engine, plain, "tfidf-vectorize", { column: "doc", maxFeatures: 30, sublinearForm: "sklearn", minDocFreq: 0.05, maxDocFreq: 0.9 }, "scikit-learn's form, the terms that are neither rare nor everywhere", { notes: true });
    // the vocabulary, applied to another table
    const other = await foldTable(engine, spec.slice(0, 3), [[1, "term0 term1 zzz", "x"], [2, null, "y"], [3, "term2 term2 term2", "z"]]);
    const memory = getTransform("tfidf-vectorize")!.transform(other.df, { column: "doc", maxFeatures: 25 } as never, out.folded!.state as never);
    const applied = await foldTypedStep(step("tfidf-vectorize", { column: "doc", maxFeatures: 25 }), `SELECT * FROM ${other.name}`, engine, out.folded!.state);
    expect(applied, "applied folds").toBeTruthy();
    sameFrame("applied", await engine.query(applied!.sql), memory.df);
    // more terms than a query holds as values: 400 documents of 800 words make 320,000 values, which are written into a table of the engine
    const wide = stream(9);
    const big = await foldTable(engine, [whole("id"), text("doc")], Array.from({ length: 400 }, (_, i): CellValue[] => [i, Array.from({ length: 30 }, () => `u${Math.floor(wide() * 800)}`).join(" ")]));
    const wideOut = await equalFold(engine, big, "tfidf-vectorize", { column: "doc", maxFeatures: 1000 }, "a vocabulary of 800 terms over 400 documents", { notes: true, state: true });
    expect(wideOut.folded!.sql).toMatch(/fold_n_/);
    // rows times the vocabulary over what the page holds
    const long = await foldTable(engine, [whole("id"), text("doc")], Array.from({ length: 5_001 }, (_, i): CellValue[] => [i, "a b"]));
    await staysInMemory(engine, long, "tfidf-vectorize", { column: "doc", maxFeatures: 1000 }, "5,001 documents at a vocabulary of 1,000");
  });

  it("Fuzzy string clustering: the spellings of a value written over by the one used most, the clusters are the state", async () => {
    const engine = await realEngine();
    const spec = [whole("id"), text("city"), text("name"), real("amount")];
    const cities = ["Lahore", "Lahor", "lahore", "Karachi", "Karchi", "Karachee", "Islamabad", "Islamabd", "Quetta", "Quetta ", "Multan"];
    const names = ["Ann Lee", "Ann Le", "Anne Lee", "Bob Ray", "Bob Rey", "Cy Wu"];
    const rows: CellValue[][] = Array.from({ length: 80 }, (_, i) => [i, i % 13 === 7 ? null : cities[(i * 5) % cities.length], i % 9 === 4 ? "" : names[(i * 3) % names.length], i * 1.5]);
    const t = await foldTable(engine, spec, rows);
    const named = await equalFold(engine, t, "fuzzy-cluster", { columns: ["city"], threshold: 2 }, "one column", { notes: true, state: true });
    expect(named.sql!.rowCount).toBe(80);
    await equalFold(engine, t, "fuzzy-cluster", { threshold: 2 }, "every text column", { notes: true, state: true });
    await equalFold(engine, t, "fuzzy-cluster", { columns: ["city", "name"], threshold: 1, maxUniqueValues: 10 }, "a smaller edit distance, only the first ten spellings", { notes: true, state: true });
    await equalFold(engine, t, "fuzzy-cluster", { columns: ["city"], threshold: 10 }, "a distance that joins every spelling", { notes: true, state: true });
    // the clusters, applied to another table: the columns the state names are read
    const other = await foldTable(engine, spec, [[1, "Lahor", "Ann Le", 1], [2, "Karchi", "Zed", 2], [3, "Nowhere", null, 3]]);
    const memory = getTransform("fuzzy-cluster")!.transform(other.df, { columns: ["city"], threshold: 2 } as never, named.folded!.state as never);
    const applied = await foldTypedStep(step("fuzzy-cluster", { columns: ["city"], threshold: 2 }), `SELECT * FROM ${other.name}`, engine, named.folded!.state);
    expect(applied, "applied folds").toBeTruthy();
    sameFrame("applied", await engine.query(applied!.sql), memory.df);
    // 1,200 different spellings at 2,000 allowed: 720,000 pairs to compare is more than the page runs
    const many = await foldTable(engine, [text("who")], Array.from({ length: 1_200 }, (_, i): CellValue[] => [`customer ${i.toString(36)} of the town`]));
    await staysInMemory(engine, many, "fuzzy-cluster", { columns: ["who"], threshold: 2, maxUniqueValues: 2000 }, "1,200 spellings at 2,000 allowed");
    // a state given is applied without comparing spellings again: a table of 1,200 spellings takes it
    const clusters = { who: { "customer 1 of the town": "customer 0 of the town" } };
    const memoryMany = getTransform("fuzzy-cluster")!.transform(many.df, { columns: ["who"], threshold: 2, maxUniqueValues: 2000 } as never, { clusterMaps: clusters } as never);
    const appliedMany = await foldTypedStep(step("fuzzy-cluster", { columns: ["who"], threshold: 2, maxUniqueValues: 2000 }), `SELECT * FROM ${many.name}`, engine, { clusterMaps: clusters });
    expect(appliedMany, "a state is applied to 1,200 spellings").toBeTruthy();
    sameFrame("applied to 1,200 spellings", await engine.query(appliedMany!.sql), memoryMany.df);
    // the same table at the default 500: only the first 500 are compared, which is what the page runs
    await equalFold(engine, many, "fuzzy-cluster", { columns: ["who"], threshold: 1 }, "the first 500 of 1,200 spellings", { notes: true });
  });

  it("Mel spectrogram: each waveform written over by its log-mel frames (a long text), the window and the filterbank are the state", async () => {
    const engine = await realEngine();
    const spec = [whole("id"), text("wave"), text("who")];
    const wave = (n: number, seed: number): string => JSON.stringify(Array.from({ length: n }, (_, i) => round(Math.sin(i / 9 + seed) * 0.8 + Math.sin(i / 2.3) * 0.1, 5)));
    const rows: CellValue[][] = [[1, wave(2000, 0), "a"], [2, wave(1200, 1), "b"], [3, null, "c"], [4, "not a waveform", "d"], [5, wave(100, 2), "e"]];
    const t = await foldTable(engine, spec, rows);
    const out = await equalFold(engine, t, "mel-spectrogram", { column: "wave", sampleRate: 16000, frameLength: 256, hopLength: 128, numMels: 20, fMax: 8000 }, "frames of 256 samples, 20 bands", { notes: true, state: true });
    expect(out.sql!.columns.map((c) => c.name)).toEqual(["id", "wave", "who"]);
    await equalFold(engine, t, "mel-spectrogram", { column: "wave", frameLength: 128, hopLength: 64, numMels: 10, logScale: false }, "no log", { notes: true, state: true });
    // the window and the filterbank, applied to another table
    const other = await foldTable(engine, spec, [[1, wave(700, 3), "x"], [2, null, "y"]]);
    const params = { column: "wave", sampleRate: 16000, frameLength: 256, hopLength: 128, numMels: 20, fMax: 8000 };
    const memory = getTransform("mel-spectrogram")!.transform(other.df, params as never, out.folded!.state as never);
    const applied = await foldTypedStep(step("mel-spectrogram", params), `SELECT * FROM ${other.name}`, engine, out.folded!.state);
    expect(applied, "applied folds").toBeTruthy();
    sameFrame("applied", await engine.query(applied!.sql), memory.df);
    // work over what the page does in about a second: five waveforms of a second of audio at the default frame
    const second = wave(16_000, 0);
    const some = await foldTable(engine, spec, Array.from({ length: 5 }, (_, i): CellValue[] => [i, second, "s"]));
    await staysInMemory(engine, some, "mel-spectrogram", { column: "wave" }, "five waveforms of a second at the default frame");
    // waveforms shorter than a frame have none, and take nothing from the work of the others
    const mixed = await foldTable(engine, spec, [...Array.from({ length: 5 }, (_, i): CellValue[] => [i, second, "s"]), ...Array.from({ length: 100 }, (_, i): CellValue[] => [100 + i, wave(100, i), "short"])]);
    await staysInMemory(engine, mixed, "mel-spectrogram", { column: "wave" }, "five waveforms of a second and a hundred that are shorter than a frame");
  });

  it("SMOTE and its hybrids, NearMiss: the train rows resampled and the other rows kept as they were, the whole table as the result", async () => {
    const engine = await realEngine();
    const plain = labelled(300, false);
    const t = await foldTable(engine, plain.spec, plain.rows);
    const withSplit = labelled(300, true);
    const s = await foldTable(engine, withSplit.spec, withSplit.rows);
    const target = { _targetColumn: "y" };
    const smote = await equalFold(engine, t, "smote", { k: 5, targetRatio: 1, randomSeed: 3, ...target }, "SMOTE to an even number", { notes: true, state: true });
    expect(smote.sql!.rowCount).toBeGreaterThan(300);
    await equalFold(engine, t, "smote", { k: 3, targetRatio: 0.5, randomSeed: 9, ...target }, "SMOTE to half", { notes: true, state: true });
    const resampled = await equalFold(engine, s, "smote", { k: 5, targetRatio: 1, randomSeed: 3, ...target }, "SMOTE of the train rows, the others as they were", { notes: true, state: true });
    expect(resampled.folded!.notes![0]).toMatch(/^Resampled the 180 train rows \(of 300\)/);
    await equalFold(engine, t, "smote-enn", { k: 4, targetRatio: 1, ennK: 3, randomSeed: 5, ...target }, "SMOTE then edited nearest neighbours", { notes: true, state: true });
    await equalFold(engine, s, "smote-enn", { k: 4, targetRatio: 0.8, ennK: 3, randomSeed: 5, ...target }, "the same on the train rows", { notes: true, state: true });
    await equalFold(engine, t, "smote-tomek", { k: 4, targetRatio: 1, randomSeed: 5, ...target }, "SMOTE then Tomek links", { notes: true, state: true });
    await equalFold(engine, s, "smote-tomek", { k: 4, targetRatio: 1, randomSeed: 5, ...target }, "the same on the train rows", { notes: true, state: true });
    const nm = await equalFold(engine, t, "near-miss", { version: 1, n: 3, ...target }, "NearMiss 1", { notes: true, state: true });
    expect(nm.sql!.rowCount).toBeLessThan(300);
    await equalFold(engine, t, "near-miss", { version: 2, n: 3, ...target }, "NearMiss 2", { notes: true, state: true });
    await equalFold(engine, s, "near-miss", { version: 3, n: 3, ...target }, "NearMiss 3 on the train rows", { notes: true, state: true });
    // without a target column the steps leave the table as it is
    await equalFold(engine, t, "smote", { k: 5, targetRatio: 1, randomSeed: 3 }, "no target column", { notes: true, state: true });
    // training-only steps are left out when a fitted flow is applied: there is nothing to fold
    expect(await foldTypedStep(step("smote", { k: 5, ...target }), `SELECT * FROM ${t.name}`, engine, smote.folded!.state)).toBeNull();
    // a whole-number feature would be given a fraction by SMOTE: that is not what a whole-number column holds
    const ints = await foldTable(engine, [whole("a"), whole("b"), text("y")], Array.from({ length: 60 }, (_, i): CellValue[] => [i % 9, (i * 7) % 11, i % 4 === 0 ? "m" : "M"]));
    await staysInMemory(engine, ints, "smote", { k: 3, targetRatio: 1, ...target }, "a whole-number feature given a fraction");
    // more rows than the page runs (the bound of each step), and a table whose result is larger than a query holds
    const rowsOver = async (id: string, n: number, extra: Record<string, unknown>) => {
      const big = await foldTable(engine, [real("a"), real("b"), text("y")], Array.from({ length: n }, (_, i): CellValue[] => [(i * 31) % 97, (i * 17) % 89, i % 5 === 0 ? "m" : "M"]));
      await staysInMemory(engine, big, id, { ...extra, ...target }, `${n} rows`);
    };
    await rowsOver("smote", 5_001, { k: 5 });
    await rowsOver("smote-enn", 1_201, { k: 5, ennK: 3 });
    await rowsOver("smote-tomek", 1_501, { k: 5 });
    await rowsOver("near-miss", 5_001, { version: 1, n: 3 });
    // 2,500 rows of 85 columns are 212,500 values, and the result of SMOTE has more rows than that: more than a query holds, so it is written into a table of the engine
    const many = labelled(2_500, false);
    const wide = await foldTable(engine, [...many.spec.slice(0, 5), ...Array.from({ length: 80 }, (_, i) => real(`f${i}`))], many.rows.map((r) => [...r.slice(0, 5), ...Array.from({ length: 80 }, (_, i) => (Number(r[0]) * (i + 1)) % 7)]));
    const synthetic = await equalFold(engine, wide, "smote", { k: 3, targetRatio: 1, ...target }, "a result of more than 200,000 values", { notes: true, state: true });
    expect(synthetic.folded!.sql).toMatch(/fold_p_/);
  });

  it("Data valuation: a value for each row from the neighbours of its features and its label, as the last column", async () => {
    const engine = await realEngine();
    const { spec, rows } = labelled(200, false);
    const t = await foldTable(engine, spec, rows);
    const labelledOut = await equalFold(engine, t, "data-valuation", { k: 5, columns: ["a", "b"], _targetColumn: "y" }, "against the label", { notes: true, state: true });
    expect(labelledOut.sql!.columns.at(-1)!.name).toBe("data_value");
    await equalFold(engine, t, "data-valuation", { k: 7 }, "no label: the density of the neighbours", { notes: true, state: true });
    const big = await foldTable(engine, [real("a"), text("y")], Array.from({ length: 2_001 }, (_, i): CellValue[] => [(i * 31) % 97, i % 5 === 0 ? "m" : "M"]));
    await staysInMemory(engine, big, "data-valuation", { k: 5, _targetColumn: "y" }, "2,001 rows");
    expect(await foldTypedStep(step("data-valuation", { k: 5, _targetColumn: "y" }), `SELECT * FROM ${t.name}`, engine, labelledOut.folded!.state)).toBeNull();
  });
});
