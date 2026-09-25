// The durable run coordinator: admission -> validate -> persist run+plan -> sequential
// topological execution -> per-node fencing-guarded commit -> terminal state. Plan §6.1: "Durable
// state transitions, dependency readiness, attempts, cancellation, leases, commit decisions. Must
// not own: Reimplementing data transforms or ML algorithms" (that's the adapters' job, dispatched
// through lib/jobs/handlers/pipelineStep.ts, never called directly).

import { awaitJob, cancelJobById } from "@/lib/jobs/enqueueAndAwait";
import { useJobStore } from "@/lib/jobs/jobStore";
import type { PipelineStepJobInput } from "@/lib/jobs/handlers/pipelineStep";
import { getActiveProjectId } from "@/lib/project-store";
import { getOperationAdapter } from "../adapters/registry";
import { pinnedAssetIds, pinnedContentMap } from "../assets/pinnedContent";
import { resolveAssetBinding } from "../assets/resolveAssetBinding";
import { getRevision } from "../definitions/revisionStore";
import { validatePipelineGraph } from "../graph/validate";
import { validateNodeConfigs } from "../graph/validateNodes";
import { resolveRunParameters } from "../parameters";
import { planPartialRun, type PartialPlan } from "./partialRun";
import { appendNodeAttempt, commitNodeResult, commitRunResult, createRun, getRun, pruneRunHistory } from "../runs/store";
import { getRunOwnerToken, getSessionId } from "./ownership";
import { computeCacheKey, lookupCachedResult, storeCachedResult } from "./resultCache";
import type {
  ArtifactReference,
  ExecuteResult,
  NodeRun,
  PipelineEdge,
  PipelineNode,
  PipelineRevision,
  PipelineRun,
  PipelineRunStatus,
  ValidateIssue,
} from "../types";

function newId(prefix: string): string {
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${rand}`;
}

export interface StartRunInput {
  projectId: string;
  revisionId: string;
  /** Values for this run's parameters (plan §8.4); anything not given uses the parameter's default. */
  parameterValues?: Record<string, unknown>;
  /** Run from this step: it and everything after it run again; the steps feeding into them reuse their last results (plan §9.7). */
  fromNodeId?: string;
  /** Reuse the result of a step whose inputs and settings haven't changed (default true). False re-runs every step. */
  reuseResults?: boolean;
  /** Why this run started; recorded on the run. Manual when omitted. */
  triggerContext?: unknown;
}

export type StartRunResult = { ok: true; runId: string } | { ok: false; issues: ValidateIssue[] };

interface RunHandle {
  cancelled: boolean;
  reuseResults: boolean;
  /** The job of the step currently executing, and whether its adapter can be interrupted. A step
   *  that can't be interrupted always runs to completion; cancel then takes effect before the next
   *  step, so an output that was written is never reported as cancelled. */
  activeJobId: string | null;
  activeJobCancellable: boolean;
  terminalPromise: Promise<PipelineRun>;
}

/** How many runs a pipeline keeps; older finished ones are removed when a new run starts. */
export const MAX_RUNS_PER_PIPELINE = 50;

const activeRuns = new Map<string, RunHandle>();

/** Runs `onExpire` once `limitMs` after the job starts RUNNING — time spent waiting for a free slot
 *  doesn't count against a step's limit. Returns a function that stops the clock. */
function startLimitClock(jobId: string, limitMs: number, onExpire: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const begin = () => {
    if (!timer && !stopped) timer = setTimeout(onExpire, limitMs);
  };
  if (useJobStore.getState().jobs[jobId]?.state === "running") begin();
  const unsubscribe = useJobStore.subscribe((state) => {
    if (state.jobs[jobId]?.state === "running") begin();
  });
  return () => {
    stopped = true;
    unsubscribe();
    if (timer) clearTimeout(timer);
  };
}

function describeLimit(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  const minutes = Math.round(ms / 60_000);
  return minutes >= 120 ? `${Math.round(minutes / 60)} h` : `${minutes} min`;
}

/** Whether this tab is executing a run right now — recovery must never touch a run that is alive here. */
export function hasActiveRuns(): boolean {
  return activeRuns.size > 0;
}

export async function startRun(input: StartRunInput): Promise<StartRunResult> {
  const stored = await getRevision(input.revisionId);
  if (!stored) {
    return { ok: false, issues: [{ severity: "error", message: `Revision "${input.revisionId}" not found.` }] };
  }
  if (stored.projectId !== input.projectId) {
    return { ok: false, issues: [{ severity: "error", message: `Revision "${input.revisionId}" belongs to a different project.` }] };
  }

  // Parameters (§8.4) are resolved at admission, before anything else looks at the steps: the run
  // executes a copy of the revision whose bound settings hold this run's values, and records them.
  // The stored revision is never changed.
  const parameters = resolveRunParameters(stored, input.parameterValues);
  if (!parameters.ok) return { ok: false, issues: parameters.issues.map((message) => ({ severity: "error" as const, message })) };
  const revision: PipelineRevision = { ...stored, nodes: parameters.nodes };

  const validation = validatePipelineGraph(revision);
  if (!validation.ok || !validation.topoOrder) {
    return { ok: false, issues: validation.issues };
  }

  // Each adapter's own validation (§9.1 step 3): config shape and whatever it can check without
  // executing anything. Data-dependent checks (columns, row counts) stay in execute().
  const adapterIssues = await validateNodeConfigs(revision.nodes, revision.edges);
  if (adapterIssues.length > 0) {
    return { ok: false, issues: adapterIssues };
  }

  // Admission-time binding resolution (§9.1 step 2): every node that declares its own binding
  // must resolve *before* anything is scheduled. A node whose adapter self-resolves from its own
  // config (recipeAdapter, today) simply has no binding to check here — see the P1 plan's
  // disclosed seam on this.
  const resolvedInputManifest: Record<string, ArtifactReference> = {};
  const bindingIssues: ValidateIssue[] = [];
  for (const node of revision.nodes) {
    if (!node.binding) continue;
    const resolved = await resolveAssetBinding(node.binding);
    if (!resolved.ok) {
      bindingIssues.push({ severity: "error", message: `Node "${node.id}": ${resolved.message}` });
      continue;
    }
    if (resolved.kind === "dataset") {
      resolvedInputManifest[node.id] = {
        kind: "Dataset",
        projectId: input.projectId,
        assetId: node.binding.assetId,
        versionId: resolved.version.id,
        completeness: "full",
      };
    }
    // A recipeSnapshot binding's provenance was already captured in the revision's own
    // dependencySnapshots at publish time — nothing further to record in the run manifest.
  }
  if (bindingIssues.length > 0) {
    return { ok: false, issues: bindingIssues };
  }

  // A partial run needs a valid earlier result for every step that feeds into the part being re-run.
  let plan: PartialPlan | null = null;
  if (input.fromNodeId) {
    const planned = await planPartialRun({ projectId: input.projectId, definitionId: revision.definitionId, revision, fromNodeId: input.fromNodeId });
    if (!planned.ok) return { ok: false, issues: planned.issues.map((message) => ({ severity: "error" as const, message })) };
    plan = planned.plan;
  }

  const ownerResult = await getRunOwnerToken(input.projectId);
  if (!ownerResult.ok) {
    return { ok: false, issues: [{ severity: "error", message: `Cannot start a run: ${ownerResult.reason}.` }] };
  }

  const now = Date.now();
  const runId = newId("pipelinerun");
  const run: PipelineRun = {
    id: runId,
    projectId: input.projectId,
    definitionId: revision.definitionId,
    revisionId: revision.id,
    triggerContext: input.triggerContext ?? { kind: "manual", ...(input.fromNodeId ? { fromNodeId: input.fromNodeId } : {}) },
    resolvedInputManifest,
    parameterValues: parameters.values,
    runtimeFingerprint: revision.contentHash,
    status: "queued",
    createdAt: now,
    updatedAt: now,
    leaseOwner: getSessionId(),
    fencingToken: ownerResult.token,
    outputRefs: [],
  };
  const nodeRuns: NodeRun[] = revision.nodes.map((node) => ({
    runId,
    nodeId: node.id,
    resolvedInputHashes: {},
    status: "pending",
    attempt: 0,
    outputCommitRefs: [],
  }));

  await createRun(run, nodeRuns);
  // Bounded history: a pipeline keeps its newest runs, so a schedule or many manual runs can't grow storage forever.
  void pruneRunHistory(input.projectId, { keepPerPipeline: MAX_RUNS_PER_PIPELINE, definitionId: revision.definitionId }).catch(() => {});

  const handle: RunHandle = { cancelled: false, reuseResults: input.reuseResults !== false, activeJobId: null, activeJobCancellable: false, terminalPromise: Promise.resolve(run) };
  handle.terminalPromise = driveRun(revision, run, validation.topoOrder, handle, plan);
  activeRuns.set(runId, handle);

  return { ok: true, runId };
}

/** Asks a run to stop. A step whose adapter supports cancellation is interrupted immediately; any
 *  other step finishes first and the run stops before the next one. */
export function cancelRun(runId: string): void {
  const handle = activeRuns.get(runId);
  if (!handle || handle.cancelled) return;
  handle.cancelled = true;
  if (handle.activeJobId && handle.activeJobCancellable) cancelJobById(handle.activeJobId);
}

export async function awaitRunTerminal(runId: string): Promise<PipelineRun> {
  const handle = activeRuns.get(runId);
  if (handle) return handle.terminalPromise;
  const run = await getRun(runId);
  if (!run) throw new Error(`Run "${runId}" not found.`);
  return run;
}

async function driveRun(revision: PipelineRevision, run: PipelineRun, topoOrder: string[], handle: RunHandle, plan: PartialPlan | null): Promise<PipelineRun> {
  const nodeById = new Map<string, PipelineNode>(revision.nodes.map((n) => [n.id, n]));
  const incomingDataEdgesByNode = new Map<string, PipelineEdge[]>();
  for (const edge of revision.edges) {
    if (edge.kind !== "data") continue;
    const list = incomingDataEdgesByNode.get(edge.targetNodeId) ?? [];
    list.push(edge);
    incomingDataEdgesByNode.set(edge.targetNodeId, list);
  }

  const nodeStatusById = new Map<string, string>(revision.nodes.map((n) => [n.id, "pending"]));
  const outputRefsByNode = new Map<string, Record<string, ArtifactReference>>();
  const fencingToken = run.fencingToken!;
  const pinned = pinnedContentMap(revision.dependencySnapshots);

  let anyRuntimeFailure = false;
  let lostOwnership = false;
  let interruptedByProjectSwitch = false;
  let failureSummary: string | undefined;
  // Quality gates that rejected (node id -> why). The gate itself succeeded; what depends on its
  // decision is withheld, and the run ends "gated" rather than failed.
  const rejectedGates = new Map<string, string>();
  // Steps that succeeded but reported findings; the run then ends "succeeded with warnings".
  let firstWarning: string | undefined;

  const noteFailure = (nodeId: string, message: string) => {
    anyRuntimeFailure = true;
    failureSummary ??= `Node "${nodeId}": ${message}`;
  };
  /** Commits a node's terminal state; flags `lostOwnership` once another session owns the run. */
  const settleNode = async (nodeId: string, status: NodeRun["status"], errorMessage?: string, extra: Partial<NodeRun> = {}): Promise<void> => {
    nodeStatusById.set(nodeId, status);
    const commit = await commitNodeResult(run.id, nodeId, fencingToken, { status, endedAt: Date.now(), errorMessage, ...extra });
    if (!commit.ok && commit.reason === "stale-fencing-token") lostOwnership = true;
  };

  const runningCommit = await commitRunResult(run.id, fencingToken, { status: "running" });
  if (!runningCommit.ok && runningCommit.reason === "stale-fencing-token") lostOwnership = true;

  for (const nodeId of topoOrder) {
    if (lostOwnership) break;
    const node = nodeById.get(nodeId)!;

    if (handle.cancelled) {
      await settleNode(nodeId, "cancelled", "Cancelled before it started.");
      continue;
    }

    // Anything in the pipeline that touches datasets or the dataset store is bound to the active
    // project (executeWhileProjectSwitched is declared unsupported) — stop rather than write into
    // whichever project the user has since switched to.
    const activeProjectId = getActiveProjectId();
    if (interruptedByProjectSwitch || (activeProjectId !== null && activeProjectId !== run.projectId)) {
      interruptedByProjectSwitch = true;
      await settleNode(nodeId, "interrupted", "Stopped because the active project changed.");
      continue;
    }

    // A partial run: a step feeding the re-run part hands over what it produced last time, and a step
    // that is neither re-run nor needed is left alone.
    if (plan) {
      const reusedResult = plan.reused.get(nodeId);
      if (reusedResult) {
        outputRefsByNode.set(nodeId, reusedResult.outputs);
        await settleNode(nodeId, "cached", `Reused from the run on ${new Date(reusedResult.at).toLocaleString()} — this run started from a later step.`, {
          startedAt: Date.now(),
          outputCommitRefs: Object.values(reusedResult.outputs),
          outputsByPort: reusedResult.outputs,
        });
        continue;
      }
      if (!plan.inScope.has(nodeId)) {
        await settleNode(nodeId, "skipped", "Not needed for this run, which started from a later step.");
        continue;
      }
    }

    const incomingEdges = incomingDataEdgesByNode.get(nodeId) ?? [];
    const withheldBy = incomingEdges.find((edge) => rejectedGates.has(edge.sourceNodeId) || nodeStatusById.get(edge.sourceNodeId) === "skipped");
    if (withheldBy) {
      const gateMessage = rejectedGates.get(withheldBy.sourceNodeId);
      await settleNode(nodeId, "skipped", gateMessage ? `Withheld: a quality gate rejected — ${gateMessage}` : "Skipped because a step it depends on was withheld.");
      continue;
    }
    const blockedBy = incomingEdges.find((edge) => {
      const status = nodeStatusById.get(edge.sourceNodeId);
      return status !== "succeeded" && status !== "cached";
    });
    if (blockedBy) {
      noteFailure(nodeId, `blocked because "${blockedBy.sourceNodeId}" did not succeed.`);
      await settleNode(nodeId, "blocked", `Blocked because "${blockedBy.sourceNodeId}" did not succeed.`);
      continue;
    }

    const inputs: Record<string, ArtifactReference> = {};
    let missingInput: string | null = null;
    for (const edge of incomingEdges) {
      const ref = outputRefsByNode.get(edge.sourceNodeId)?.[edge.sourcePort];
      if (ref) inputs[edge.targetPort] = ref;
      else missingInput ??= `"${edge.sourceNodeId}" finished without producing its "${edge.sourcePort}" output.`;
    }
    if (missingInput) {
      noteFailure(nodeId, missingInput);
      await settleNode(nodeId, "failed", missingInput);
      continue;
    }

    // A step that opted in and whose inputs and settings match its last result is not run again.
    const adapter = getOperationAdapter(node.operationId);
    let cacheKey: string | null = null;
    if (adapter?.cacheResult && adapter.inputPorts.filter((p) => p.required).every((p) => inputs[p.name])) {
      try {
        cacheKey = await computeCacheKey({ definitionId: run.definitionId, node, inputs, pinned, pinnedIds: pinnedAssetIds(node) });
        const hit = handle.reuseResults ? await lookupCachedResult(run.projectId, run.definitionId, nodeId, cacheKey) : null;
        if (hit) {
          outputRefsByNode.set(nodeId, hit.outputs);
          await settleNode(nodeId, "cached", "Reused the result of an earlier run — its inputs and settings haven't changed.", { startedAt: Date.now(), outputCommitRefs: Object.values(hit.outputs), outputsByPort: hit.outputs });
          continue;
        }
      } catch {
        cacheKey = null; // a broken cache never stops a step from running
      }
    }

    const attemptNumber = 1; // No retry path yet — always the (only) first attempt.
    const attemptId = `${run.id}:${nodeId}:${attemptNumber}`;
    const startedAt = Date.now();

    const runningNodeCommit = await commitNodeResult(run.id, nodeId, fencingToken, { status: "running", attempt: attemptNumber, startedAt });
    if (!runningNodeCommit.ok) {
      if (runningNodeCommit.reason === "stale-fencing-token") lostOwnership = true;
      break;
    }
    await appendNodeAttempt({ attemptId, runId: run.id, nodeId, attemptNumber, runtimeJobId: attemptId, startedAt, logRefs: [], idempotencyKey: attemptId });

    if (handle.cancelled) {
      await settleNode(nodeId, "cancelled", "Cancelled before it started.");
      continue;
    }

    try {
      const jobInput: PipelineStepJobInput = {
        definitionId: run.definitionId,
        pipelineRunId: run.id,
        nodeId,
        attemptId,
        projectId: run.projectId,
        operationId: node.operationId,
        operationVersion: node.operationVersion,
        config: node.config,
        inputs,
        parameters: run.parameterValues,
        pinned,
      };
      // The job id is the attempt id, so the UI can find this step's live progress from the node's
      // attempt alone.
      handle.activeJobId = attemptId;
      handle.activeJobCancellable = getOperationAdapter(node.operationId)?.capabilities.cancellation === true;
      useJobStore.getState().enqueue({
        id: attemptId,
        projectId: run.projectId,
        kind: "pipelineStep",
        title: `Pipeline step: ${node.operationId}`,
        input: jobInput,
      });
      if (handle.cancelled && handle.activeJobCancellable) cancelJobById(attemptId);
      // A step's time limit (only steps that can be interrupted have one; admission refuses the rest).
      let timedOut = false;
      const stopLimitClock = node.timeoutMs && handle.activeJobCancellable ? startLimitClock(attemptId, node.timeoutMs, () => { timedOut = true; cancelJobById(attemptId); }) : null;
      const job = await awaitJob(attemptId);
      stopLimitClock?.();
      handle.activeJobId = null;
      handle.activeJobCancellable = false;

      if (job.state === "cancelled" && timedOut && !handle.cancelled) {
        // Stopped by its own limit, not by a person: the step failed.
        const message = `Stopped after its time limit (${describeLimit(node.timeoutMs!)}).`;
        noteFailure(nodeId, message);
        await settleNode(nodeId, "failed", message);
        continue;
      }
      if (job.state === "cancelled") {
        handle.cancelled = true;
        await settleNode(nodeId, "cancelled", "Cancelled.");
        continue;
      }
      if (job.state !== "done") {
        throw new Error(job.error?.message ?? `Pipeline step job for node "${nodeId}" ended in state "${job.state}".`);
      }

      const executeResult = (job.resultRefs as { executeResult?: ExecuteResult } | undefined)?.executeResult;
      const outputs = executeResult?.outputs ?? {};
      outputRefsByNode.set(nodeId, outputs);
      if (executeResult?.gate && !executeResult.gate.approved) {
        rejectedGates.set(nodeId, executeResult.gate.message);
        failureSummary ??= `Quality gate rejected — ${executeResult.gate.message}`;
      }
      const warnings = executeResult?.warnings?.filter(Boolean);
      if (warnings?.length) firstWarning ??= warnings[0];
      await settleNode(nodeId, "succeeded", undefined, { outputCommitRefs: Object.values(outputs), outputsByPort: outputs, ...(warnings?.length ? { warnings } : {}) });
      if (cacheKey && executeResult?.ok && Object.keys(outputs).length > 0) void storeCachedResult(run.projectId, run.definitionId, nodeId, cacheKey, outputs, run.id).catch(() => {});
      if (lostOwnership) break;
    } catch (err) {
      handle.activeJobId = null;
      handle.activeJobCancellable = false;
      const message = err instanceof Error ? err.message : String(err);
      noteFailure(nodeId, message);
      await settleNode(nodeId, "failed", message);
    }
  }

  activeRuns.delete(run.id);

  if (lostOwnership) {
    // A takeover happened mid-flight — this is exactly "a late result from an expired owner must
    // not commit": stop making any further writes and report whatever the run's row now says
    // (written by whichever session actually still owns it).
    return (await getRun(run.id))!;
  }

  const finalStatus: PipelineRunStatus = interruptedByProjectSwitch
    ? "interrupted"
    : handle.cancelled
      ? "cancelled"
      : anyRuntimeFailure
        ? "failed"
        : rejectedGates.size > 0
          ? "gated"
          : firstWarning
            ? "succeeded_with_warnings"
            : "succeeded";
  const outputRefs: ArtifactReference[] = [...outputRefsByNode.values()].flatMap((refs) => Object.values(refs));
  await commitRunResult(run.id, fencingToken, { status: finalStatus, outputRefs, failureSummary: failureSummary ?? (finalStatus === "succeeded_with_warnings" ? `Finished with a warning — ${firstWarning}` : undefined) });

  return (await getRun(run.id))!;
}
