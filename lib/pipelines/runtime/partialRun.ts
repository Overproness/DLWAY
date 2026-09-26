// Re-running a pipeline from one step (plan §9.7). The chosen step and everything after it run again;
// each step feeding into them reuses what it produced the last time — but only when that result is
// still valid: the step and EVERYTHING upstream of it have the same settings, the pipeline pinned the
// same graphs, and what it produced still exists. If a needed result can't be reused the run is
// refused with the reason, rather than quietly re-running (and, say, retraining) a step the person
// meant to skip. Steps that are neither re-run nor needed are skipped.

import { hashBlob } from "@/lib/dataHub/storage/hash";
import { stableStringify } from "@/lib/stableStringify";
import { getOperationAdapter } from "../adapters/registry";
import { getRevision } from "../definitions/revisionStore";
import { pinnedAssetIds, pinnedContentMap } from "../assets/pinnedContent";
import { resolveRunParameters } from "../parameters";
import { getNodeRuns, queryRunsByProject } from "../runs/store";
import type { ArtifactReference, AssetSnapshot, PipelineEdge, PipelineNode, PipelineRevision } from "../types";
import { outputsStillExist } from "./resultCache";

export interface ReusedResult {
  outputs: Record<string, ArtifactReference>;
  /** The earlier run whose result is reused, and when it started. */
  runId: string;
  at: number;
}

export interface PartialPlan {
  /** The chosen step and everything after it: these run. */
  inScope: Set<string>;
  /** Steps outside that set that feed into it, with the results they hand over. */
  reused: Map<string, ReusedResult>;
}

export type PartialPlanResult = { ok: true; plan: PartialPlan } | { ok: false; issues: string[] };

const HISTORY_TO_SEARCH = 20;
const ACTIVE = new Set(["queued", "validating", "running", "cancelling"]);

type GraphView = { nodes: PipelineNode[]; edges: PipelineEdge[]; dependencySnapshots: AssetSnapshot[] };

function dataEdges(edges: PipelineEdge[]): PipelineEdge[] {
  return edges.filter((e) => e.kind === "data");
}

/** Everything reachable from `start` by following edges forwards (or backwards), `start` included. */
function reach(start: string[], edges: PipelineEdge[], direction: "forward" | "backward"): Set<string> {
  const next = new Map<string, string[]>();
  for (const e of dataEdges(edges)) {
    const [from, to] = direction === "forward" ? [e.sourceNodeId, e.targetNodeId] : [e.targetNodeId, e.sourceNodeId];
    next.set(from, [...(next.get(from) ?? []), to]);
  }
  const seen = new Set(start);
  const queue = [...start];
  while (queue.length > 0) {
    for (const id of next.get(queue.shift()!) ?? []) {
      if (!seen.has(id)) {
        seen.add(id);
        queue.push(id);
      }
    }
  }
  return seen;
}

/** Whether a step runs another pipeline, or takes what such a step made — its result can change without this pipeline changing. */
function dependsOnNestedPipeline(view: GraphView, nodeId: string): boolean {
  const closure = reach([nodeId], view.edges, "backward");
  return view.nodes.some((n) => closure.has(n.id) && getOperationAdapter(n.operationId)?.control?.role === "subrun");
}

/** Identifies what a step's result depends on: the step and every step upstream of it — operation,
 *  version and settings — how they connect, and the pinned graphs they read. */
export async function stepSignature(view: GraphView, nodeId: string): Promise<string | null> {
  if (!view.nodes.some((n) => n.id === nodeId)) return null;
  const closure = reach([nodeId], view.edges, "backward");
  const pinned = pinnedContentMap(view.dependencySnapshots);
  const nodes = view.nodes
    .filter((n) => closure.has(n.id))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((n) => ({
      id: n.id,
      operationId: n.operationId,
      operationVersion: n.operationVersion,
      config: n.config,
      pinned: Object.fromEntries(pinnedAssetIds(n).filter((id) => id in pinned).map((id) => [id, pinned[id]])),
    }));
  const edges = dataEdges(view.edges)
    .filter((e) => closure.has(e.sourceNodeId) && closure.has(e.targetNodeId))
    .map((e) => [e.sourceNodeId, e.sourcePort, e.targetNodeId, e.targetPort].join("\u0000"))
    .sort();
  return hashBlob(new Blob([stableStringify({ v: 1, nodes, edges })], { type: "application/json" }));
}

/** The results a partial run reuses, or why it can't be one. `revision` holds the steps as this run will
 *  execute them (parameter values already applied). */
export async function planPartialRun(input: { projectId: string; definitionId: string; revision: PipelineRevision; fromNodeId: string }): Promise<PartialPlanResult> {
  const { revision, fromNodeId } = input;
  if (!revision.nodes.some((n) => n.id === fromNodeId)) return { ok: false, issues: [`The step "${fromNodeId}" isn't in this pipeline.`] };

  const inScope = reach([fromNodeId], revision.edges, "forward");
  const feeders = [...new Set(dataEdges(revision.edges).filter((e) => inScope.has(e.targetNodeId) && !inScope.has(e.sourceNodeId)).map((e) => e.sourceNodeId))];
  const reused = new Map<string, ReusedResult>();
  if (feeders.length === 0) return { ok: true, plan: { inScope, reused } };

  const runs = (await queryRunsByProject(input.projectId))
    .filter((r) => r.definitionId === input.definitionId && !ACTIVE.has(r.status))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, HISTORY_TO_SEARCH);
  const revisions = new Map<string, PipelineRevision | undefined>([[revision.id, revision]]);
  const issues: string[] = [];
  const nested = new Set<string>();

  for (const feeder of feeders) {
    if (dependsOnNestedPipeline(revision, feeder)) {
      nested.add(feeder);
      issues.push(feeder);
      continue;
    }
    const wanted = await stepSignature(revision, feeder);
    let found: ReusedResult | null = null;
    for (const run of runs) {
      const nodeRun = (await getNodeRuns(run.id)).find((n) => n.nodeId === feeder);
      if (!nodeRun || (nodeRun.status !== "succeeded" && nodeRun.status !== "cached") || !nodeRun.outputsByPort) continue;

      if (!revisions.has(run.revisionId)) revisions.set(run.revisionId, await getRevision(run.revisionId));
      const earlier = revisions.get(run.revisionId);
      if (!earlier) continue;
      // The earlier run's steps as IT executed them, with the parameter values it used.
      const applied = resolveRunParameters(earlier, run.parameterValues);
      if (!applied.ok) continue;
      if ((await stepSignature({ nodes: applied.nodes, edges: earlier.edges, dependencySnapshots: earlier.dependencySnapshots }, feeder)) !== wanted) continue;
      if (!(await outputsStillExist(input.projectId, nodeRun.outputsByPort))) continue;
      found = { outputs: nodeRun.outputsByPort, runId: run.id, at: run.createdAt };
      break;
    }
    if (found) reused.set(feeder, found);
    else issues.push(feeder);
  }

  if (issues.length > 0) {
    return {
      ok: false,
      issues: issues.map((id) =>
        nested.has(id)
          ? `Step "${id}" runs another pipeline, or depends on one that does. That pipeline can change without this one changing, so its result is never reused — run the whole pipeline first.`
          : `Step "${id}" has no earlier result to reuse — its settings, or what feeds it, changed since it last ran, or its outputs were removed. Run the whole pipeline first.`,
      ),
    };
  }
  return { ok: true, plan: { inScope, reused } };
}
