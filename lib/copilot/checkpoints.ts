// Per-turn undo: before the first mutation to a given path this turn, the
// pre-change content (or "didn't exist") is captured lazily. Reverting
// applies the inverse through the same single-writer applyFileChanges path.

export interface TurnCheckpoint {
  turnId: string;
  /** path -> content before this turn touched it; undefined means the file didn't exist. */
  snapshots: Map<string, string | undefined>;
}

export function createCheckpoint(turnId: string): TurnCheckpoint {
  return { turnId, snapshots: new Map() };
}

function recordBeforeChange(checkpoint: TurnCheckpoint, path: string, before: string | undefined) {
  if (!checkpoint.snapshots.has(path)) checkpoint.snapshots.set(path, before);
}

export function computeRevert(checkpoint: TurnCheckpoint): { files: Record<string, string>; deletions: string[] } {
  const files: Record<string, string> = {};
  const deletions: string[] = [];
  for (const [path, before] of checkpoint.snapshots) {
    if (before === undefined) deletions.push(path);
    else files[path] = before;
  }
  return { files, deletions };
}

/**
 * Wraps a workspace's applyChanges so every mutation is checkpointed first.
 * Pass the wrapped function into the turn's ToolContext instead of the raw
 * applyChanges — tools themselves stay unaware checkpoints exist.
 */
export function withCheckpointTracking(
  applyChanges: (files: Record<string, string>, deletions?: string[]) => Promise<void>,
  getFiles: () => Record<string, string>,
  checkpoint: TurnCheckpoint,
): (files: Record<string, string>, deletions?: string[]) => Promise<void> {
  return async (files, deletions = []) => {
    const current = getFiles();
    for (const path of Object.keys(files)) recordBeforeChange(checkpoint, path, current[path]);
    for (const path of deletions) recordBeforeChange(checkpoint, path, current[path]);
    await applyChanges(files, deletions);
  };
}
