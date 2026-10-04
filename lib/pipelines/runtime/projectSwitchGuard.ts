// A pipeline run belongs to the project it started in: the steps write into that project's datasets, so changing the
// open project mid-run would stop it (the coordinator ends such a run as "interrupted" at the next step). Anything about
// to switch or close the project asks here first: if a run is going, a dialog (RunGuardDialog, mounted once in Studio)
// offers to keep working or stop the run and carry on; stopping waits until the run has actually settled.
//
// With no dialog mounted (tests, or before Studio has rendered) there is nobody to ask and the switch goes ahead — the
// run then stops by itself, cleanly, as it always did.


export interface ActiveRunInfo {
  runId: string;
  definitionId: string;
  /** The pipeline's name. */
  name: string;
}

/** Asked with the runs in the way and a function that stops them (resolving once they have settled); answers whether to go ahead. */
export type LeaveProjectHandler = (runs: ActiveRunInfo[], stop: () => Promise<void>) => Promise<boolean>;

let handler: LeaveProjectHandler | null = null;

/** Registers the one dialog that asks. Returns a function that unregisters it. */
export function setLeaveProjectHandler(next: LeaveProjectHandler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

/** Resolves true when it is fine to leave `projectId` — nothing is running in it, or the person chose to stop it — false to stay. */
export async function confirmLeaveProject(projectId: string | null | undefined): Promise<boolean> {
  if (!projectId || !handler) return true;
  // Loaded here, not at the top: the views that call this (Projects, the editor) shouldn't carry the run engine with them.
  const { awaitRunTerminal, cancelRun, listActiveRuns } = await import("./coordinator");
  const active = listActiveRuns().filter((run) => run.projectId === projectId);
  if (active.length === 0) return true;
  const { getDefinition } = await import("../definitions/revisionStore");
  const runs: ActiveRunInfo[] = await Promise.all(
    active.map(async (run) => ({ runId: run.runId, definitionId: run.definitionId, name: (await getDefinition(run.definitionId).catch(() => undefined))?.name ?? "A pipeline" })),
  );
  const stop = async () => {
    for (const run of active) cancelRun(run.runId);
    await Promise.all(active.map((run) => awaitRunTerminal(run.runId).catch(() => undefined)));
  };
  return handler(runs, stop);
}
