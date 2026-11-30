// The experiment tracker's live tables and its dashboard page, drawn the way the dashboard draws them.

import { describe, expect, it } from "vitest";
import { computeWidgetChartData, effectiveConditionsFor, type WidgetChartContext } from "../../components/studio/dashboard/chartData";
import type { DashboardWidget, FilterCondition } from "../../components/studio/dashboard/types";
import { buildExperimentsPage } from "../../lib/experiments/dashboardPage";
import type { RunRow } from "../../lib/experiments/index";
import { LIVE_EXPERIMENT_CURVES_ID, LIVE_EXPERIMENT_RUNS_ID, experimentNames, experimentSources } from "../../lib/experiments/liveTables";

const run = (id: string, extra: Partial<RunRow>): RunRow => ({
  id, kind: "builder", name: "cnn", status: "completed", startedAt: 0, finishedAt: 1, durationMs: 1, design: { id: null, name: "CNN" }, data: { datasetId: "d", name: "iris", versionId: "v", versionNumber: 1 },
  params: { learningRate: 0.01 }, metrics: {}, history: [], seed: 1, group: null, tags: [], note: "", starred: false, runtime: null, verified: null, verifies: null, ...extra,
});

const rows: RunRow[] = [
  run("a1", { group: "g", seed: 1, finishedAt: 1, metrics: { testAccuracy: 0.9, valAccuracy: 0.88 }, history: [{ epoch: 1, valAccuracy: 0.5 }, { epoch: 2, valAccuracy: 0.8 }] }),
  run("a2", { group: "g", seed: 2, finishedAt: 2, metrics: { testAccuracy: 0.92, valAccuracy: 0.9 }, history: [{ epoch: 1, valAccuracy: 0.6 }] }),
  run("b", { name: "cnn", seed: 3, finishedAt: 3, params: { learningRate: 0.1 }, metrics: { testAccuracy: 0.7 }, history: [{ epoch: 1, valAccuracy: 0.4 }] }),
];

describe("the experiment tables", () => {
  it("names the runs of a group alike, and tells two experiments of one name apart", () => {
    const names = experimentNames(rows);
    expect([names.get("a1"), names.get("a2"), names.get("b")]).toEqual(["cnn", "cnn", "cnn (2)"]);
  });

  it("offers the runs and their curves as live dashboard sources", () => {
    expect(experimentSources([])).toEqual([]);
    const [runs, curves] = experimentSources(rows);
    expect(runs).toMatchObject({ id: LIVE_EXPERIMENT_RUNS_ID, live: true, access: "inline" });
    expect(runs.headers).toEqual(expect.arrayContaining(["experiment", "run", "testAccuracy", "valAccuracy", "learningRate"]));
    expect(runs.records).toHaveLength(3);
    expect(curves.id).toBe(LIVE_EXPERIMENT_CURVES_ID);
    expect(curves.records).toHaveLength(4);
  });

  it("draws one bar for each experiment with the mean of its runs, the setting scatter, the curves and the runs", () => {
    const page = buildExperimentsPage(rows);
    expect(page.widgets.map((w) => w.id)).toEqual(["experiments-by-name", "experiments-by-setting", "experiments-curves", "experiments-table"]);
    const sources = experimentSources(rows);
    const ctx: WidgetChartContext = {
      parameters: [], sources, calculatedFields: [], aggregateCache: {},
      datasetCache: Object.fromEntries(sources.map((s) => [s.id, { name: s.name, headers: s.headers, rows: s.rows, records: s.records } as never])),
      conditionsFor: (w: DashboardWidget): FilterCondition[] => effectiveConditionsFor(w, { page: { filterConditions: page.filterConditions, crossFilter: null }, globalFilters: [], widgets: page.widgets, datasetCache: Object.fromEntries(sources.map((s) => [s.id, { headers: s.headers }])) }),
    };
    const draw = (id: string) => computeWidgetChartData(page.widgets.find((w) => w.id === id)!, ctx);

    const bars = draw("experiments-by-name");
    expect(bars.hasConfig).toBe(true);
    expect(bars.chartData.find((d) => d.name === "cnn")!.testAccuracy).toBeCloseTo(0.91, 12);
    expect(bars.chartData.find((d) => d.name === "cnn (2)")!.testAccuracy).toBeCloseTo(0.7, 12);
    expect(page.widgets[0].marks.errorBars).toEqual({ kind: "ci", confidence: 0.95 });

    expect(draw("experiments-by-setting").chartData).toHaveLength(3);
    const curves = draw("experiments-curves");
    expect(curves.hasConfig).toBe(true);
    expect(curves.chartData).toHaveLength(2);
    const table = draw("experiments-table");
    expect(table.hasConfig).toBe(true);
    expect(table.chartData.length).toBeGreaterThan(0);
  });
});
