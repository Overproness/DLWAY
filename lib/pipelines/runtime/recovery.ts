// Interrupted-run recovery: a run the tab was closed or reloaded on stays "running" in storage
// forever unless something settles it. This settles it — conservatively: it never resumes a run and
// never re-invokes an adapter. A step that was running at the time becomes `needs_reconciliation`
// (its real outcome is unknown), with a note naming whatever it had already recorded in the project
// (found by the `pipelineRunId` / `nodeId` every adapter stamps on what it writes — see
// assets/commitProvenance.ts), so nothing a step wrote is silently forgotten and nothing is
// silently duplicated: the user sees "it had already written vN" before deciding to run again.
//
// Only call it where no run can be alive: this tab is the project's leader and has no run of its own
// in flight (see recoverInterruptedRunsSafely).

import { getAllByIndex as idbGetAllByIndex, put as idbPut } from "@/lib/idb/db";
import { openStudioDb } from "@/lib/idb/schema";
import { getProjectLockState } from "@/lib/project-store";
import { findStepOutputs } from "../assets/commitProvenance";
import { getNodeRuns } from "../runs/store";
import type { NodeRunStatus, PipelineRun, PipelineRunStatus } from "../types";
import { hasActiveRuns } from "./coordinator";

const NON_TERMINAL_RUN_STATUSES = new Set<PipelineRunStatus>(["queued", "validating", "running", "cancelling"]);

function describeWritten(names: string[]): string {
  const shown = names.slice(0, 3).join(", ");
  return `It had already recorded ${names.length} item${names.length === 1 ? "" : "s"} in the project (${shown}${names.length > 3 ? ", …" : ""}); they stay where they are — check them before running again.`;
}

export async function recoverInterruptedRuns(projectId: string): Promise<void> {
  const db = await openStudioDb();
  const runs = await idbGetAllByIndex<PipelineRun>(db, "pipelineRuns", "by_project", projectId);
  const interrupted = runs.filter((run) => NON_TERMINAL_RUN_STATUSES.has(run.status));

  for (const run of interrupted) {
    const nodeRuns = await getNodeRuns(run.id);
    let reconcile = 0;
    for (const nodeRun of nodeRuns) {
      // A "running" node's real outcome is unknown at reload — did it finish? half-commit?
      // needs_reconciliation is exactly the status §9.5 defines for this uncertainty, and this
      // function must never guess by re-invoking the adapter to find out.
      let nextStatus: NodeRunStatus | null = null;
      let errorMessage: string | undefined;
      if (nodeRun.status === "running") {
        nextStatus = "needs_reconciliation";
        reconcile++;
        const written = findStepOutputs(projectId, run.id, nodeRun.nodeId).map((a) => a.name);
        errorMessage = `Stopped while running — the tab was closed or reloaded. ${written.length > 0 ? describeWritten(written) : "Nothing it wrote was found in the project."}`;
      } else if (nodeRun.status === "pending" || nodeRun.status === "ready") {
        nextStatus = "cancelled";
        errorMessage = "Never started — the run was interrupted first.";
      }
      if (nextStatus) await idbPut(db, "nodeRuns", { ...nodeRun, status: nextStatus, errorMessage: errorMessage ?? nodeRun.errorMessage, endedAt: Date.now() });
    }
    await idbPut(db, "pipelineRuns", {
      ...run,
      status: "interrupted",
      updatedAt: Date.now(),
      failureSummary: run.failureSummary ?? `Interrupted — the tab was closed or reloaded while this run was in progress${reconcile > 0 ? `; ${reconcile} step${reconcile === 1 ? " needs" : "s need"} checking` : ""}.`,
    });
  }
}

/** recoverInterruptedRuns, but only where it is safe: this tab must hold the project's lock (another
 *  tab may be the one running it) and have no run of its own in flight. Returns whether it ran. */
export async function recoverInterruptedRunsSafely(projectId: string): Promise<boolean> {
  if (getProjectLockState() !== "leader" || hasActiveRuns()) return false;
  await recoverInterruptedRuns(projectId);
  return true;
}
