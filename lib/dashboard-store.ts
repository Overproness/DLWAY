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
