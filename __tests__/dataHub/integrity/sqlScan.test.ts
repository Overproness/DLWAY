// The scan of a table too large for the page: its split checks in SQL over the whole table say what the JavaScript checks say about the same rows, and the other checks run on a sample.
// The SQL runs on DuckDB-WASM, the engine the Studio runs in the browser.

import { describe, expect, it } from "vitest";
import { compactEvidence } from "../../../lib/dataHub/integrity/largeVersion";
import { scanIntegrity } from "../../../lib/dataHub/integrity/scan";
import { scanLargeTable } from "../../../lib/dataHub/integrity/sqlScan";
import type { IntegrityReport } from "../../../lib/dataHub/integrity/types";
import { integrityInputForVersion } from "../../../lib/dataHub/integrity/versionScan";
import type { DatasetMLSchema } from "../../../lib/dataHub/schema/mlSchema";
import { wasmEngine } from "../../helpers/duckdbWasmNodeEngine";
import { clean, withDates, withExactDuplicates, withPatients, withUnseenClass, type Table } from "./fixtures";

const roles = { roles: [{ name: "label", role: "target" }, { name: "id", role: "id" }, { name: "seen", role: "timestamp" }], updatedAt: 0 } as unknown as DatasetMLSchema;

const csv = (table: Table) => [table.headers.join(","), ...table.records.map((r) => table.headers.map((h) => (r[h] === undefined ? "" : String(r[h]))).join(","))].join("\n");

async function load(table: Table, name: string) {
  const engine = await wasmEngine();
  await engine.registerFile(`${name}.csv`, new Blob([csv(table)]));
  return { engine, source: `read_csv_auto('${name}.csv', all_varchar = true)` };
}

const summary = (report: IntegrityReport) =>
  report.findings.filter((f) => ["S1", "S3", "S4", "S5", "S6"].includes(f.check)).map((f) => ({ id: f.id, severity: f.severity, title: f.title, affected: f.measure.affectedRows }));

describe("a large table's scan", () => {
  // copies after the patients and dates, so a copied test row is its training row in every column; the new class last (a label is not a feature)
  const planted = withUnseenClass(withExactDuplicates(withDates(withPatients(clean(900), true), true), 14));

  it("says of the whole table what the in-page checks say, and reads the rows it names", async () => {
    const { engine, source } = await load(planted, "planted");
    const input = integrityInputForVersion(planted.headers, planted.records.map((r) => Object.fromEntries(planted.headers.map((h) => [h, r[h] === undefined ? "" : String(r[h])]))), roles);
    const inPage = scanIntegrity(input, { deep: false });
    const large = await scanLargeTable(engine, source, { mlSchema: roles, deep: false, run: async (i, deep) => scanIntegrity(i, { deep }), sampleRows: 300 });
    await engine.close();
    expect(summary(large.report).sort((a, b) => a.id.localeCompare(b.id))).toEqual(summary(inPage).sort((a, b) => a.id.localeCompare(b.id)));
    expect(summary(large.report).map((f) => f.id)).toEqual(expect.arrayContaining(["S1:features", "S3:patient_id", "S4:seen", "S5:absent"]));
    expect(large.report.context.rows).toBe(900);
    expect(large.report.context.parts).toEqual(inPage.context.parts);
    expect(large.report.notes[0].note).toMatch(/900 rows.*sample of 300.*ran on every row/);
    // the evidence of a copy points at the copy and the training row it copies, among the records handed back
    const copy = large.report.findings.find((f) => f.id === "S1:features")!;
    for (const [train, held] of copy.evidence.pairs!.slice(0, 5)) {
      expect(large.records[train].split).toBe("train");
      expect(large.records[held].split).toBe("test");
      for (const h of ["x1", "x2", "colour"]) expect(large.records[held][h]).toBe(large.records[train][h]);
    }
    expect(large.report.band).toBe("untrusted");
    expect(large.report.score).toBeLessThanOrEqual(49);
  }, 60000);

  it("keeps with the scan only the rows its findings point at, pointing into them", async () => {
    const { engine, source } = await load(planted, "kept");
    const large = await scanLargeTable(engine, source, { mlSchema: roles, deep: false, run: async (i, deep) => scanIntegrity(i, { deep }), sampleRows: 300 });
    await engine.close();
    const compact = compactEvidence(large.report, large.records);
    expect(compact.records.length).toBeLessThan(large.records.length);
    const copy = compact.report.findings.find((f) => f.id === "S1:features")!;
    const [train, held] = copy.evidence.pairs![0];
    expect(compact.records[train].split).toBe("train");
    expect(compact.records[held].x1).toBe(compact.records[train].x1);
    for (const finding of compact.report.findings) for (const id of finding.evidence.rows ?? []) expect(compact.records[id]).toBeDefined();
  }, 60000);

  it("finds a clean table clean, and says it only sampled when there is no split column", async () => {
    const table = clean(500, 3);
    const { engine, source } = await load(table, "clean");
    const large = await scanLargeTable(engine, source, { mlSchema: roles, deep: false, run: async (i, deep) => scanIntegrity(i, { deep }), sampleRows: 200 });
    expect(summary(large.report)).toEqual([]);
    const unsplit = await scanLargeTable(engine, `(SELECT id, x1, x2, colour, label FROM ${source})`, { mlSchema: roles, deep: false, run: async (i, deep) => scanIntegrity(i, { deep }), sampleRows: 200 });
    await engine.close();
    expect(unsplit.report.context.rows).toBe(500);
    expect(unsplit.report.notes[0].note).toMatch(/no split column/);
  }, 60000);
});
