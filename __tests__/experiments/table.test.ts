// The Experiments table (M5, §4.4): seed groups folded into one line with their interval, grouping, sorting, CSV and LaTeX, and Research rows with their annotations.

import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { applyQuery } from "../../lib/experiments/query";
import { availableColumns, cellText, defaultColumns, itemsOf, sectionsOf, sortItems, toCsv, toLatex, type Column } from "../../lib/experiments/table";
import { hunks } from "../../components/studio/experiments/DiffPanel";
import { diffLines } from "../../lib/experiments/diff";
import type { RunRow } from "../../lib/experiments/index";

const row = (id: string, over: Partial<RunRow> = {}): RunRow => ({
  id, kind: "builder", name: "net", status: "completed", startedAt: 1, finishedAt: Number(id.replace(/\D/g, "")) * 1000 || 1000, durationMs: 4200,
  design: { id: "g", name: "Net" }, data: { datasetId: "d", name: "iris", versionId: "v", versionNumber: 2 },
  params: { epochs: 10, batchSize: 16, learningRate: 0.01 }, metrics: { valAccuracy: 0.9, valLoss: 0.3 }, history: [], seed: 1, group: null, tags: [], note: "", starred: false, runtime: null, verified: null, verifies: null, ...over,
});

const grouped = [
  row("r1", { group: "g1", seed: 1, metrics: { valAccuracy: 0.9 } }),
  row("r2", { group: "g1", seed: 2, metrics: { valAccuracy: 0.92 } }),
  row("r3", { group: "g1", seed: 3, metrics: { valAccuracy: 0.91 } }),
  row("r4", { name: "other", params: { epochs: 10, batchSize: 32, learningRate: 0.01 }, metrics: { valAccuracy: 0.5 }, tags: ["baseline"], data: { datasetId: "d", name: "iris", versionId: "v1", versionNumber: 1 } }),
  row("r5", { verifies: "r1", group: "g1", metrics: { valAccuracy: 0.9 } }),
];

describe("lines of the table", () => {
  it("folds a seed group into one line and leaves a verification repeat on its own", () => {
    const items = itemsOf(grouped);
    expect(items.map((i) => i.id)).toEqual(["group:g1", "r4", "r5"]);
    expect(items[0].rows).toHaveLength(3);
    const name: Column = { id: "name", label: "Run" };
    expect(cellText(items[0], name)).toBe("net (3 runs)");
    expect(cellText(items[0], { id: "metric:valAccuracy", label: "valAccuracy" })).toMatch(/^0\.9100 ± 0\.02\d+$/);
    expect(cellText(items[0], { id: "seed", label: "Seed" })).toBe("1, 2, 3");
  });

  it("offers the settings that vary first, and groups and sorts by them", () => {
    expect(availableColumns(grouped).params[0]).toBe("batchSize");
    expect(defaultColumns(grouped).map((c) => c.id)).toContain("param:batchSize");
    const items = itemsOf(grouped);
    expect(sectionsOf(items, "param:batchSize").map((s) => s.label)).toEqual(["batchSize = 16", "batchSize = 32"]);
    expect(sectionsOf(items, "tag").map((s) => s.label)).toEqual(["baseline", "untagged"]);
    expect(sectionsOf(items, "data").map((s) => s.label)).toEqual(["iris v1", "iris v2"]);
    expect(sortItems(items, { id: "metric:valAccuracy", label: "a" }, "desc").map((i) => i.id)).toEqual(["group:g1", "r5", "r4"]);
    expect(applyQuery(grouped, "tag:baseline").map((r) => r.id)).toEqual(["r4"]);
  });
});

describe("what it exports", () => {
  it("writes a CSV that a spreadsheet cannot read as a formula", () => {
    const items = itemsOf([row("r1", { name: "=cmd(1)" }), row("r2", { name: 'a,"b"' })]);
    const csv = toCsv(items, [{ id: "name", label: "Run" }]);
    expect(csv).toBe('Run\r\n"\'=cmd(1)"\r\n"a,""b"""\r\n');
  });

  it("sets a figure in bold only when it is reliably better than every other, never for one run", () => {
    const strong = [1, 2, 3, 4, 5].map((i) => row(`a${i}`, { group: "A", name: "wide_net", seed: i, metrics: { valAccuracy: 0.95 + i * 0.001 } }));
    const weak = [1, 2, 3, 4, 5].map((i) => row(`b${i}`, { group: "B", name: "narrow", seed: i, metrics: { valAccuracy: 0.7 + i * 0.001 } }));
    const latex = toLatex(itemsOf([...strong, ...weak]), ["valAccuracy"]);
    expect(latex).toContain("wide\\_net & \\textbf{$0.9530 \\pm");
    expect(latex).not.toContain("narrow & \\textbf");
    const single = toLatex(itemsOf([row("r1", { metrics: { valAccuracy: 0.99 } }), row("r2", { metrics: { valAccuracy: 0.1 } })]), ["valAccuracy"]);
    expect(single.replace("\\textbf{", "")).not.toContain("textbf");
    expect(single).not.toContain("\\textbf{0.99");
  });
});

describe("the script diff", () => {
  it("keeps the changed lines with some context and folds the rest", () => {
    const a = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    const b = a.replace("line 15", "line fifteen");
    const shown = hunks(diffLines(a, b));
    expect(shown.filter((l) => l.kind === "fold")).toHaveLength(2);
    expect(shown.some((l) => l.kind === "added" && l.text === "line fifteen")).toBe(true);
    expect(shown.length).toBeLessThan(12);
  });
});

describe("Research runs in the table", () => {
  it("keeps tags beside a frozen run and names it by its experiment", async () => {
    const { annotateResearchRun, researchAnnotations } = await import("../../lib/experiments/research");
    await annotateResearchRun("p", "run_1", { tags: ["Base Line", "base-line"], starred: true });
    expect(await researchAnnotations("p", "run_1")).toMatchObject({ tags: ["base-line"], starred: true });
  });
});
