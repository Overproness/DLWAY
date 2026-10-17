// A dashboard on screen, without the screen: widgets, slicers, filters, parameters and a dataset, and the numbers each widget draws from them, worked out by the dashboard's own data layer (effectiveConditionsFor →
// computeWidgetChartData). The P13 and P14 suites use it to hold GlobalMart Mini's golden numbers against what a visual, a slicer or a pivot gives.
import { computeWidgetChartData, effectiveConditionsFor } from "../../../components/studio/dashboard/chartData";
import { createShelfState, DEFAULT_MARKS, type AggFn, type CalculatedField, type CrossFilterState, type DashboardParameter, type DashboardWidget, type Field, type FilterCondition, type InteractionMode } from "../../../components/studio/dashboard/types";
import type { ChartDataRow } from "../../../components/studio/dashboard/chartGenerators/types";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";

/** The dataset every widget reads (id d1). Set it once the table is built. */
export const dataset: { records: Record<string, unknown>[] } = { records: [] };

export function recordsOf(df: DataFrame): Record<string, unknown>[] {
  return Array.from({ length: df.rowCount }, (_, i) => Object.fromEntries(df.columns.map((c) => [c.name, c.values[i]])));
}

export const dimension = (id: string): Field => ({ id, name: id, type: "dimension" }) as Field;
export const measure = (id: string, agg: AggFn = "sum"): Field => ({ id, name: id, type: "measure", agg }) as Field;
export const calculated = (id: string, name: string, expression: string): CalculatedField => ({ id, name, expression, resultType: "measure", datasetId: "d1" }) as CalculatedField;
export const calculatedField = (cf: CalculatedField): Field => ({ id: `__calc_${cf.id}`, name: cf.name, type: "measure", calc: true, formulaMeasure: true }) as Field;
export const widget = (id: string, chartType: string, patch: Partial<DashboardWidget["shelves"]>, extra: Partial<DashboardWidget> = {}): DashboardWidget => ({ id, chartType, shelves: { ...createShelfState(), ...patch }, marks: { ...DEFAULT_MARKS }, datasetId: "d1", x: 0, y: 0, width: 400, height: 300, ...extra });
export const slicer = (id: string, field: Field, selection: (string | number)[] = [], marksPatch: Partial<DashboardWidget["marks"]> = {}): DashboardWidget => widget(id, "slicer", { columns: [field] }, { sliceSelection: selection, marks: { ...DEFAULT_MARKS, ...marksPatch } });
export const condition = (patch: Partial<FilterCondition> & Pick<FilterCondition, "field" | "op">): FilterCondition => ({ id: `f-${patch.field}-${patch.op}`, fieldType: "dimension", scope: "page", ...patch });

/** What is on the screen apart from the widget being worked out: the other widgets (slicers among them), the page's filters and cross-filter, the report's filters, the parameters, the calculated fields. */
export interface Scene {
  widgets?: DashboardWidget[];
  page?: FilterCondition[];
  crossFilter?: CrossFilterState | null;
  /** What a picked mark does to the other visuals on the page (the default is to filter them). */
  interactionMode?: InteractionMode;
  global?: FilterCondition[];
  parameters?: DashboardParameter[];
  calcs?: CalculatedField[];
}
export const datasetCache = () => ({ d1: { id: "d1", name: "d1", headers: Object.keys(dataset.records[0] ?? {}), records: dataset.records } as never });
export const conditionsOf = (target: DashboardWidget, scene: Scene): FilterCondition[] =>
  effectiveConditionsFor(target, { page: { filterConditions: scene.page ?? [], crossFilter: scene.crossFilter ?? null, interactionMode: scene.interactionMode }, globalFilters: scene.global ?? [], widgets: scene.widgets ?? [target], datasetCache: datasetCache() });
/** Everything the data layer gives for a widget: the rows, and also the measure keys and notices. */
export const chartResult = (target: DashboardWidget, scene: Scene = {}) =>
  computeWidgetChartData(target, { parameters: scene.parameters ?? [], sources: [], datasetCache: datasetCache(), aggregateCache: {}, calculatedFields: scene.calcs ?? [], conditionsFor: (w) => conditionsOf(w, scene) });
export const chart = (target: DashboardWidget, scene: Scene = {}): ChartDataRow[] => chartResult(target, scene).chartData as ChartDataRow[];
export const asMap = (rows: ChartDataRow[], key: string): Record<string, number> => Object.fromEntries(rows.map((r) => [r.name, Number(r[key])]));
export const total = (rows: ChartDataRow[], key: string): number => rows.reduce((s, r) => s + Number(r[key]), 0);
/** The one number a card draws. */
export const card = (field: Field, scene: Scene = {}, id = "card"): number => Number(chart(widget(id, "card", { rows: [field] }), scene)[0]?.[field.id]);
/** The same sum worked out without the dashboard: by hand over the rows. */
export const handSum = (key: string, where: (r: Record<string, unknown>) => boolean = () => true): number => dataset.records.filter(where).reduce((s, r) => s + Number(r[key]), 0);
export const round = (v: number, digits = 2): number => Math.round(v * 10 ** digits) / 10 ** digits;
