// The small things the Studio keeps for itself, and the owner's own files, so that the modules add up to what the project holds.
// None of these can be deleted from here: the records are bookkeeping other things depend on, and the files are the owner's own
// work. They are listed so that what the manager cannot free is still accounted for.

import { getAll as idbGetAll, getAllByIndex } from "@/lib/idb/db";
import { loadProject, loadSavedProjects } from "@/lib/project-store";
import type { StorageProvider } from "../providers";
import type { ProvidedItem, StorageModule } from "../types";
import { blobHashesIn } from "../usage";

interface Group {
  id: string;
  title: string;
  subtitle: string;
  module: StorageModule;
  viewOnly: string;
  rows: unknown[];
}

const KEPT_FOR_ITSELF = "The Studio keeps these for itself, and other things depend on them.";

export const recordsProvider: StorageProvider = {
  id: "builtin:records",
  module: "other",
  order: 90,

  async scan(ctx) {
    const [recipes, jobs, snapshots, kv] = await Promise.all([
      getAllByIndex<unknown>(ctx.db, "recipes", "by_project", ctx.projectId),
      getAllByIndex<unknown>(ctx.db, "jobs", "by_project_state", IDBKeyRange.bound([ctx.projectId, ""], [ctx.projectId, "￿"])),
      idbGetAll<unknown>(ctx.db, "assetSnapshots", IDBKeyRange.bound([ctx.projectId, ""], [ctx.projectId, "￿"])),
      idbGetAll<{ key: string; projectId?: string }>(ctx.db, "kv"),
    ]);
    // Rows the research and pipelines providers already took have these prefixes.
    const settings = kv.filter((row) => typeof row.key === "string" && !row.key.startsWith("research:") && !row.key.startsWith("pipelineCache:") && (row.projectId === ctx.projectId || row.key.includes(`:${ctx.projectId}`)));
    const project = loadProject(ctx.projectId);
    const groups: Group[] = [
      { id: "records:recipes", title: "Transform recipes", subtitle: "How each transformed table was made", module: "dataHub", viewOnly: KEPT_FOR_ITSELF, rows: recipes },
      { id: "records:snapshots", title: "Pipeline snapshots", subtitle: "Copies of what a pipeline read, kept so a run can be repeated", module: "pipelines", viewOnly: KEPT_FOR_ITSELF, rows: snapshots },
      { id: "records:jobs", title: "Background jobs", subtitle: "The history of imports, conversions and clean-ups", module: "other", viewOnly: KEPT_FOR_ITSELF, rows: jobs },
      { id: "records:settings", title: "Settings and saved views", subtitle: "Source links, saved collections, the semantic model and the like", module: "other", viewOnly: KEPT_FOR_ITSELF, rows: settings },
      { id: "records:project", title: "Project settings and activity", subtitle: "Layout, settings and the activity log", module: "other", viewOnly: KEPT_FOR_ITSELF, rows: project ? [{ layout: project.layout, settings: project.settings, git: project.git, active: project.active, activity: project.activity }] : [] },
    ];

    const items: ProvidedItem[] = [];
    for (const group of groups) {
      if (group.rows.length === 0) continue;
      const hashes = new Set<string>();
      let bytes = 0;
      for (const row of group.rows) {
        const text = JSON.stringify(row) ?? "";
        bytes += text.length;
        for (const hash of blobHashesIn(text)) hashes.add(hash);
      }
      items.push({ id: group.id, kind: "records", module: group.module, title: group.title, subtitle: group.subtitle, hashes, ownBytes: bytes, records: group.rows.length, actions: [], viewOnly: group.viewOnly });
      await ctx.tick();
    }

    // The owner's own files, as kept in this browser for a project with no folder (and as a copy for one with a folder).
    const session = loadSavedProjects().find((saved) => saved.id === ctx.projectId);
    const files = Object.values(session?.fileContents ?? {});
    const fileBytes = files.reduce((sum, content) => sum + (typeof content === "string" ? content.length : 0), 0);
    if (files.length > 0) {
      items.push({
        id: "code:files",
        kind: "files",
        module: "code",
        title: "Project files",
        subtitle: `${files.length} file${files.length === 1 ? "" : "s"} kept in this browser`,
        hashes: [],
        ownBytes: fileBytes,
        records: files.length,
        target: { view: "code" },
        actions: [],
        viewOnly: "These are your own files. Manage them in the Explorer.",
      });
    }
    return items;
  },

  async deleteItem() {
    throw new Error("These records cannot be deleted from here.");
  },
};

/** The "Unused files" item is made by the usage arithmetic; deleting it needs nothing of its own, because letting go of the files
 *  nothing names is what the manager does after every delete. */
export const unusedFilesProvider: StorageProvider = {
  id: "builtin:unused",
  module: "other",
  order: 2000,
  async scan() {
    return [];
  },
  async deleteItem() {
    /* the reclaim step after the delete does the work */
  },
};
