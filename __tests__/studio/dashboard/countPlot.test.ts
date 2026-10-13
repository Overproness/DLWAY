import { describe, it, expect } from "vitest";
import { COUNT_PLOT_MEASURE, countByCategory, computeWidgetChartData, type WidgetChartContext } from "../../../components/studio/dashboard/chartData";
import { getShelfSlots } from "../../../components/studio/dashboard/shelfConfig";
import { createShelfState, DEFAULT_MARKS, type DashboardWidget, type Field } from "../../../components/studio/dashboard/types";
import { getGenerator } from "../../../components/studio/dashboard/chartGenerators";
import { CHART_REGISTRY } from "../../../components/studio/chart-registry";

const rows = [
  { species: "setosa", site: "north" },
  { species: "setosa", site: "south" },
  { species: "virginica", site: "north" },
  { species: "setosa", site: "north" },
  { species: "virginica", site: "north" },
  { species: "versicolor", site: "south" },
  { species: "", site: "south" },
  { species: null, site: "south" },
];

describe("countByCategory", () => {
  it("counts rows per category, largest first", () => {
    const { chartData, measureKeys } = countByCategory(rows, "species");
    expect(measureKeys).toEqual([COUNT_PLOT_MEASURE]);
    expect(chartData.map((d) => [d.name, d[COUNT_PLOT_MEASURE]])).toEqual([
      ["setosa", 3],
      ["virginica", 2],
      ["(missing)", 2],
      ["versicolor", 1],
    ]);
  });

  it("splits each category by a second field, one series per value", () => {
    const { chartData, measureKeys } = countByCategory(rows, "species", "site");
    expect(measureKeys.sort()).toEqual(["north", "south"]);
    const setosa = chartData.find((d) => d.name === "setosa")!;
    expect(setosa).toMatchObject({ north: 2, south: 1 });
    const versicolor = chartData.find((d) => d.name === "versicolor")!;
    expect(versicolor).toMatchObject({ north: 0, south: 1 });
  });

  it("keeps only the ten most common split values", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ species: "a", site: `s${i % 15}` }));
    expect(countByCategory(many, "species", "site").measureKeys).toHaveLength(10);
  });

  it("returns an empty chart for no rows", () => {
    expect(countByCategory([], "species")).toEqual({ chartData: [], measureKeys: [COUNT_PLOT_MEASURE] });
  });
});

describe("count plot widget", () => {
  const dimension = (id: string): Field => ({ id, name: id, type: "dimension" }) as Field;
  const widget = (patch: Partial<DashboardWidget["shelves"]>): DashboardWidget => ({
    id: "w1",
    chartType: "count-plot",
    shelves: { ...createShelfState(), ...patch },
    marks: { ...DEFAULT_MARKS },
    datasetId: "d1",
    x: 0,
    y: 0,
    width: 320,
    height: 280,
  });
  const ctx = (): WidgetChartContext => ({
    parameters: [],
    sources: [],
    datasetCache: { d1: { id: "d1", name: "d1", headers: ["species", "site"], records: rows } as never },
    aggregateCache: {},
    calculatedFields: [],
    conditionsFor: () => [],
  });

  it("draws counts with no measure at all", () => {
    const result = computeWidgetChartData(widget({ columns: [dimension("species")] }), ctx());
    expect(result.hasConfig).toBe(true);
    expect(result.measureKeys).toEqual([COUNT_PLOT_MEASURE]);
    expect(result.chartData[0]).toMatchObject({ name: "setosa", [COUNT_PLOT_MEASURE]: 3 });
  });

  it("waits for a category before drawing", () => {
    expect(computeWidgetChartData(widget({}), ctx()).hasConfig).toBe(false);
  });

  it("offers a Category well and an optional Split by well, and no measure well", () => {
    const slots = getShelfSlots("count-plot");
    expect(slots.map((s) => s.label)).toEqual(["Category", "Split by"]);
    expect(slots.every((s) => s.acceptType === "dimension")).toBe(true);
  });

  it("is in the chart list and has a generator", () => {
    expect(CHART_REGISTRY.some((c) => c.key === "count-plot")).toBe(true);
    expect(getGenerator("count-plot")).toBeTypeOf("function");
  });
});
