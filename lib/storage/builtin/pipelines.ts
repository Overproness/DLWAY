// Pipelines in the storage manager: one item per pipeline, holding its definition, its published revisions, every run and what is
// recorded under a run (node results, attempts, events), and the cached results it keeps. The datasets and models a run made are
// project assets that belong to Data Hub and the Model Builder, and are not counted here. Deleting goes through the pipelines'
// own functions, which refuse while a run is active; the run history can be trimmed to the newest runs.

import { getAll as idbGetAll, getAllByIndex } from "@/lib/idb/db";
import type { PipelineDefinition, PipelineRun } from "@/lib/pipelines/types";
import { deleteDefinition } from "@/lib/pipelines/definitions/revisionStore";
import { planRunPrune, pruneRunHistory } from "@/lib/pipelines/runs/store";
import { findDependents } from "../dependents";
import type { StorageProvider } from "../providers";
import type { ProvidedItem } from "../types";
import { blobHashesIn } from "../usage";

/** How many of a pipeline's newest runs "trim the run history" keeps. */
export const KEEP_RUNS = 5;

const ACTIVE = new Set<PipelineRun["status"]>(["queued", "validating", "running", "cancelling"]);

interface Measured {
  bytes: number;
  records: number;
  hashes: Set<string>;
}

function measure(into: Measured, rows: unknown[]): void {
  for (const row of rows) {
    const text = JSON.stringify(row) ?? "";
    into.bytes += text.length;
    into.records++;
    for (const hash of blobHashesIn(text)) into.hashes.add(hash);
  }
}

/** A run and everything recorded under it. */
async function measureRun(db: IDBDatabase, run: PipelineRun, into: Measured): Promise<void> {
  measure(into, [run]);
  measure(into, await idbGetAll(db, "nodeRuns", IDBKeyRange.bound([run.id, ""], [run.id, "￿"])));
  measure(into, await getAllByIndex(db, "nodeAttempts", "by_run_node", IDBKeyRange.bound([run.id, ""], [run.id, "￿"])));
  measure(into, await idbGetAll(db, "runEvents", IDBKeyRange.bound([run.id, 0], [run.id, Number.MAX_SAFE_INTEGER])));
}

async function runsOf(db: IDBDatabase, definitionId: string): Promise<PipelineRun[]> {
  return getAllByIndex<PipelineRun>(db, "pipelineRuns", "by_definition", IDBKeyRange.bound([definitionId, 0], [definitionId, Number.MAX_SAFE_INTEGER]));
}

export const pipelinesProvider: StorageProvider = {
  id: "builtin:pipelines",
  module: "pipelines",
  order: 20,

  async scan(ctx) {
    const definitions = await getAllByIndex<PipelineDefinition>(ctx.db, "pipelineDefinitions", "by_project", ctx.projectId);
    const cacheRows = (await idbGetAll<{ key: string }>(ctx.db, "kv")).filter((row) => typeof row.key === "string" && row.key.startsWith(`pipelineCache:${ctx.projectId}:`));
    const items: ProvidedItem[] = [];
    for (const definition of definitions) {
      const measured: Measured = { bytes: 0, records: 0, hashes: new Set() };
      measure(measured, [definition]);
      measure(measured, await getAllByIndex(ctx.db, "pipelineRevisions", "by_definition", IDBKeyRange.bound([definition.id, 0], [definition.id, Number.MAX_SAFE_INTEGER])));
      const runs = await runsOf(ctx.db, definition.id);
      for (const run of runs) {
        await measureRun(ctx.db, run, measured);
        await ctx.tick();
      }
      measure(measured, cacheRows.filter((row) => row.key.startsWith(`pipelineCache:${ctx.projectId}:${definition.id}:`)));
      items.push({
        id: `pipeline:${definition.id}`,
        kind: "pipeline",
        title: definition.name,
        subtitle: `${runs.length} run${runs.length === 1 ? "" : "s"} recorded`,
        createdAt: definition.createdAt,
        updatedAt: definition.updatedAt,
        hashes: measured.hashes,
        ownBytes: measured.bytes,
        records: measured.records,
        target: { view: "pipelines" },
        actions: runs.length > KEEP_RUNS ? ["delete", "pruneRuns"] : ["delete"],
        ref: { definitionId: definition.id },
      });
    }
    return items;
  },

  async describeDelete(projectId, item, action) {
    const definitionId = item.ref?.definitionId as string | undefined;
    if (!definitionId) return {};
    const { openStudioDb } = await import("@/lib/idb/schema");
    const db = await openStudioDb();
    if (action === "pruneRuns") {
      const plan = await planRunPrune(projectId, { keepPerPipeline: KEEP_RUNS, definitionId });
      if (plan.runIds.length === 0) return { frees: 0, refusal: `This pipeline has no more than its newest ${KEEP_RUNS} runs, or the older ones hold an incremental step's position.` };
      const doomed = new Set(plan.runIds);
      const measured: Measured = { bytes: 0, records: 0, hashes: new Set() };
      for (const run of (await runsOf(db, definitionId)).filter((r) => doomed.has(r.id))) await measureRun(db, run, measured);
      return { frees: measured.bytes, usedBy: [`${plan.runIds.length} older run${plan.runIds.length === 1 ? "" : "s"} and their step results; the newest ${KEEP_RUNS} stay`] };
    }
    const running = (await runsOf(db, definitionId)).some((run) => ACTIVE.has(run.status));
    if (running) return { refusal: "This pipeline has a run in progress. Cancel it or wait for it to finish first." };
    return { usedBy: await findDependents(projectId, [definitionId], { ignoreDefinitionId: definitionId }) };
  },

  async deleteItem(projectId, item, action) {
    const definitionId = item.ref?.definitionId as string | undefined;
    if (!definitionId) throw new Error("This pipeline can no longer be found.");
    if (action === "pruneRuns") {
      await pruneRunHistory(projectId, { keepPerPipeline: KEEP_RUNS, definitionId });
      return;
    }
    const result = await deleteDefinition(definitionId);
    if (!result.ok) throw new Error(result.reason);
  },
};
