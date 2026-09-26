// Dashboard (visual report) persistence.
//
// Dashboard.tsx's full state (pages/widgets, global filters, bookmarks,
// parameters, calculated fields, field-type overrides) is otherwise entirely
// ephemeral — this module stores it as one "visualReport" project asset, the
// same way lib/project-store.ts stores every other asset, so it round-trips
// through the existing localStorage manifest for free. It's then ALSO
// mirrored to its own file at .dlway/visualizations/dashboard.json for
// disk-backed folders, the same way project-store.ts mirrors the whole
// manifest to .dlway/project.json — see CodeEditor.tsx's onWriteVisualization
// handler, which listens for the "studio:writeVisualization" event dispatched
// below.
import type {
  DashboardPage,
  FilterCondition,
  DashboardBookmark,
  DashboardStory,
  DashboardParameter,
  CalculatedField,
} from "@/components/studio/dashboard/types";
import { createShelfState } from "@/components/studio/dashboard/types";
import { getActiveProjectId, getAsset, upsertAsset } from "@/lib/project-store";

// Dashboard.tsx models a single dashboard (multiple pages within it) per
// project today, so a fixed asset id keeps every save updating the same
// asset/file instead of accumulating duplicates.
export const DASHBOARD_ASSET_ID = "visual-report-main";
const VISUALIZATION_FILE_NAME = "dashboard.json";

export interface DashboardDocument {
  pages: DashboardPage[];
  activePageId: string;
  globalFilters: FilterCondition[];
  bookmarks: DashboardBookmark[];
  stories?: DashboardStory[];
  parameters: DashboardParameter[];
  calculatedFields: CalculatedField[];
  fieldTypeOverrides: Record<string, "dimension" | "measure">;
}

const canUseStorage = () => typeof window !== "undefined";

function isDashboardDocument(value: unknown): value is DashboardDocument {
  return (
    !!value &&
    typeof value === "object" &&
    Array.isArray((value as DashboardDocument).pages) &&
    (value as DashboardDocument).pages.length > 0
  );
}

/** Merges a persisted widget's shelves over the current ShelfState shape. A document saved
 *  before a shelf role existed (e.g. playAxis, added for the animated-scatter feature) round-trips
 *  through JSON with that key simply absent — every renderer that reads widget.shelves.<role>[0]
 *  (Dashboard.tsx, ChartArea.tsx, chartGenerators/*) assumes the array is always there and throws
 *  "Cannot read properties of undefined" otherwise. Spreading the widget's own shelves last means
 *  any role it does have still wins; only genuinely missing roles fall back to []. */
function normalizeDashboardDocument(doc: DashboardDocument): DashboardDocument {
  return {
    ...doc,
    pages: doc.pages.map((page) => ({
      ...page,
      widgets: page.widgets.map((widget) => ({
        ...widget,
        shelves: { ...createShelfState(), ...widget.shelves },
      })),
    })),
  };
}

/** Loads the persisted dashboard for a project, or null if none was ever saved. */
export function loadDashboardDocument(projectId?: string): DashboardDocument | null {
  const id = projectId || getActiveProjectId();
  if (!id) return null;
  const asset = getAsset(DASHBOARD_ASSET_ID, id);
  const doc = asset?.metadata?.document;
  return isDashboardDocument(doc) ? normalizeDashboardDocument(doc) : null;
}

/**
 * Persists the dashboard into the project's asset registry (localStorage,
 * mirrored to .dlway/project.json by CodeEditor) and additionally mirrors it
 * to its own file at .dlway/visualizations/dashboard.json.
 */
export function saveDashboardDocument(doc: DashboardDocument, projectId?: string) {
  if (!canUseStorage()) return;
  const id = projectId || getActiveProjectId();
  if (!id) return;

  const asset = upsertAsset(
    {
      id: DASHBOARD_ASSET_ID,
      type: "visualReport",
      name: "Dashboard",
      module: "visuals",
      status: "ready",
      metadata: { document: doc },
    },
    id,
  );
  if (!asset) return;

  window.dispatchEvent(
    new CustomEvent("studio:writeVisualization", {
      detail: { projectId: id, fileName: VISUALIZATION_FILE_NAME, content: JSON.stringify(doc, null, 2) },
    }),
  );
}

// ── Dataset version pins ─────────────────────────────────────────────────────────────────────────
// A dashboard normally draws each dataset's newest version. A pin keeps it on one version: "pinned to
// v5" means a later version (an upload, a transform, another pipeline) doesn't change what the
// dashboard shows until it is followed again. Pins live beside the document in the same asset's
// metadata rather than inside it, so the dashboard's own autosave — which rewrites the document —
// can never overwrite a pin a pipeline set while it was open.

export type DatasetPins = Record<string, string>;

const EMPTY_PINS: DatasetPins = {};

export function loadDatasetPins(projectId?: string): DatasetPins {
  const id = projectId || getActiveProjectId();
  if (!id) return EMPTY_PINS;
  const pins = getAsset(DASHBOARD_ASSET_ID, id)?.metadata?.datasetPins;
  if (!pins || typeof pins !== "object" || Array.isArray(pins)) return EMPTY_PINS;
  return Object.fromEntries(Object.entries(pins as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== ""));
}

/** Pins a dataset to a version, or follows its newest again when `versionId` is null. Returns false when nothing could be saved. */
export function saveDatasetPin(datasetId: string, versionId: string | null, projectId?: string): boolean {
  if (!canUseStorage()) return false;
  const id = projectId || getActiveProjectId();
  if (!id || !datasetId) return false;
  const next: DatasetPins = { ...loadDatasetPins(id) };
  if (versionId) next[datasetId] = versionId;
  else delete next[datasetId];
  return !!upsertAsset({ id: DASHBOARD_ASSET_ID, type: "visualReport", name: "Dashboard", module: "visuals", status: "ready", metadata: { datasetPins: next } }, id);
}
