// P13 — what a saved dashboard keeps. The dashboard is one document in the project (pages, widgets, filters, bookmarks, stories, parameters, page sizes); saving it and opening it again must give back every part of it, and a page saved before
// a part existed still opens. Kept apart from p13-dashboards.test.ts because it runs the project store on an in-memory IndexedDB.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { ok } from "./harness/parity";
import { createDashboardPage, createShelfState, DEFAULT_MARKS, type DashboardBookmark, type DashboardWidget, type Field } from "../../components/studio/dashboard/types";
import type { DashboardDocument } from "../../lib/dashboard-store";

const dimension = (id: string): Field => ({ id, name: id, type: "dimension" }) as Field;
const measure = (id: string): Field => ({ id, name: id, type: "measure", agg: "sum" }) as Field;
const widget = (id: string, chartType: string, patch: Partial<DashboardWidget["shelves"]>, extra: Partial<DashboardWidget> = {}): DashboardWidget => ({ id, chartType, shelves: { ...createShelfState(), ...patch }, marks: { ...DEFAULT_MARKS }, datasetId: "d1", x: 20, y: 20, width: 400, height: 300, ...extra });

/** The three pages of the brief, with what the other tests build: slicers, a drill-through target, filters, parameters. */
function brief(): DashboardDocument {
  const overview = { ...createDashboardPage("Executive Overview"), id: "overview", widgets: [widget("k", "card", { rows: [measure("sales")] }), widget("w-region", "column", { columns: [dimension("region")], rows: [measure("sales")] }), widget("s-region", "slicer", { columns: [dimension("region")] }, { sliceSelection: ["East"], marks: { ...DEFAULT_MARKS, slicerStyle: "tile", slicerRelevantOnly: true } })] };
  const explorer = { ...createDashboardPage("Sales Explorer"), id: "explorer", canvas: { width: 1920, height: 1080 }, widgets: [widget("w-axis", "column", { columns: [{ ...dimension("region"), paramId: "p-axis" } as Field], rows: [measure("sales")] })] };
  const detail = { ...createDashboardPage("Customer 360"), id: "c360", drillthroughFields: ["cust_id"], filterConditions: [{ id: "dt", field: "cust_id", fieldType: "dimension" as const, op: "in" as const, values: ["C001"], scope: "page" as const }] };
  const bookmarks: DashboardBookmark[] = [1, 2, 3, 4, 5].map((i) => ({ id: `b${i}`, name: `Point ${i}`, pageId: "overview", filterConditions: [], crossFilter: i === 3 ? { field: "region", value: "Asia", sourceWidgetId: "w-region" } : null, sliceSelections: { "s-region": i === 2 ? ["East"] : [] }, selectedWidgetId: null, caption: `Caption ${i}` }));
  return {
    pages: [overview, explorer, detail],
    activePageId: "explorer",
    globalFilters: [{ id: "g", field: "status", fieldType: "dimension", op: "not_in", values: ["Cancelled"], scope: "all_pages" }],
    bookmarks,
    stories: [{ id: "st", name: "H1 2024 Review", pointBookmarkIds: bookmarks.map((b) => b.id) }],
    parameters: [{ id: "p-axis", name: "Axis", kind: "list", listValues: ["region", "category", "segment"], currentValue: "category" }, { id: "p-n", name: "N", kind: "number", numberRange: { min: 1, max: 7, step: 1 }, currentValue: 3 }],
    calculatedFields: [{ id: "m", name: "Margin %", expression: "DIVIDE(SUM([profit]), SUM([sales]))", resultType: "measure", datasetId: "d1" }],
    fieldTypeOverrides: { qty: "dimension" },
  } as DashboardDocument;
}

describe("P13 — a saved dashboard", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  async function store() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../lib/project-store");
    await projectStore.initProjectStore();
    projectStore.ensureProject("proj-1", "proj-1");
    projectStore.setActiveProjectId("proj-1");
    return import("../../lib/dashboard-store");
  }
  const roundTrip = async (doc: DashboardDocument): Promise<DashboardDocument> => {
    const s = await store();
    expect(s.loadDashboardDocument()).toBeNull();
    s.saveDashboardDocument(doc);
    const back = s.loadDashboardDocument();
    expect(back).not.toBeNull();
    return back!;
  };

  ok("P13.S006", "A dashboard of several pages is saved and opened again: three pages by name, the open page, the drill-through target and its fields", async () => {
    const back = await roundTrip(brief());
    expect(back.pages.map((p) => p.name)).toEqual(["Executive Overview", "Sales Explorer", "Customer 360"]);
    expect(back.activePageId).toBe("explorer");
    expect(back.pages[2].drillthroughFields).toEqual(["cust_id"]);
    expect(back.pages[0].widgets.map((w) => w.chartType)).toEqual(["card", "column", "slicer"]);
  });

  ok("P13.S104", "The named versions of a dashboard are saved with it: after saving and opening again each version has its name, its time and the pages it kept", async () => {
    const doc = brief();
    const snapshot = { pages: doc.pages.slice(0, 1), activePageId: "overview", globalFilters: doc.globalFilters, bookmarks: doc.bookmarks, stories: doc.stories ?? [], parameters: doc.parameters };
    const versions = [{ id: "v2", name: "Before restoring “Launch”", at: 1760000000000, auto: true, snapshot }, { id: "v1", name: "Launch", at: 1750000000000, snapshot: { ...snapshot, pages: doc.pages } }];
    const back = await roundTrip({ ...doc, versions });
    expect(back.versions!.map((v) => [v.name, v.at, !!v.auto])).toEqual([["Before restoring “Launch”", 1760000000000, true], ["Launch", 1750000000000, false]]);
    expect(back.versions![1].snapshot.pages.map((p) => p.name)).toEqual(["Executive Overview", "Sales Explorer", "Customer 360"]);
    expect(back.versions![0].snapshot.pages).toHaveLength(1);
    expect((await roundTrip(doc)).versions).toBeUndefined(); // a dashboard saved without versions opens without them
  });

  ok("P13.S001", "Each page keeps its own size: the 16:9 page stays 1280 × 720 and the 1920 × 1080 page stays full HD", async () => {
    const back = await roundTrip(brief());
    expect(back.pages.map((p) => p.canvas)).toEqual([{ width: 1280, height: 720 }, { width: 1920, height: 1080 }, { width: 1280, height: 720 }]);
  });

  ok("P13.S063", "Bookmarks come back with their filters, cross-filter and slicer selections", async () => {
    const back = await roundTrip(brief());
    expect(back.bookmarks).toHaveLength(5);
    expect(back.bookmarks[1].sliceSelections).toEqual({ "s-region": ["East"] });
    expect(back.bookmarks[2].crossFilter).toEqual({ field: "region", value: "Asia", sourceWidgetId: "w-region" });
    expect(back.pages[0].widgets[2]).toMatchObject({ sliceSelection: ["East"], marks: { slicerStyle: "tile", slicerRelevantOnly: true } });
  });

  ok("P13.S064", "A story comes back with its five points in order and each point's caption", async () => {
    const back = await roundTrip(brief());
    expect(back.stories).toHaveLength(1);
    const story = back.stories![0];
    expect(story.name).toBe("H1 2024 Review");
    expect(story.pointBookmarkIds.map((id) => back.bookmarks.find((b) => b.id === id)?.caption)).toEqual(["Caption 1", "Caption 2", "Caption 3", "Caption 4", "Caption 5"]);
  });

  ok("P13.S080", "Parameters come back with their kind, range and current value, and the report's filters and calculated fields with them", async () => {
    const back = await roundTrip(brief());
    expect(back.parameters).toEqual(brief().parameters);
    expect(back.globalFilters).toEqual(brief().globalFilters);
    expect(back.calculatedFields[0].name).toBe("Margin %");
    expect(back.pages[1].widgets[0].shelves.columns[0]).toMatchObject({ paramId: "p-axis" });
  }, { level: "L1" });

  ok("P13.S006", "A page saved before pages had sizes or newer shelves still opens: it gets a size that holds its charts and the shelves it lacks", async () => {
    const old = brief();
    const page = old.pages[0] as unknown as { canvas?: unknown; widgets: { shelves: Record<string, unknown>; x: number; width: number }[] };
    delete page.canvas;
    delete page.widgets[0].shelves.playAxis;
    page.widgets[1].x = 1500;
    const back = await roundTrip(old);
    expect(back.pages[0].canvas!.width).toBeGreaterThanOrEqual(1500 + 400);
    expect(back.pages[0].widgets[0].shelves.playAxis).toEqual([]);
  });
});
