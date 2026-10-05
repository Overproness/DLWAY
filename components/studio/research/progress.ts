// How far the current generated project has climbed. Each rung is true or false on its own —
// generated, smoke-checked, fully run, published — and is read from saved records, so the stage
// rail and the ladder beside Generate & run always say the same thing.

import type { FigurePublication } from "@/lib/research/figures/coordinator";
import type { GenerationManifest, ResearchRun, ResearchSpec } from "@/lib/research/types";

export interface ProjectProgress {
  /** Source conflicts still waiting for a decision. */
  openDecisions: number;
  /** The committed generation was built from the current specification revision. */
  current: boolean;
  /** A completed smoke check of this generation. */
  smoke: boolean;
  /** Completed full runs of this generation. */
  fullRuns: number;
  /** Completed runs of this generation whose figures reached the Dashboard. */
  publishedRuns: number;
  /** Figures those publications marked ready. */
  figures: number;
}

export function projectProgress(
  spec: ResearchSpec,
  generation: GenerationManifest | null,
  runs: ResearchRun[],
  publications: Record<string, FigurePublication>,
): ProjectProgress {
  const own = generation ? runs.filter((run) => run.generationId === generation.id && run.status === "completed") : [];
  const published = own.filter((run) => publications[run.id]?.status === "completed");
  return {
    openDecisions: spec.conflicts.filter((conflict) => !conflict.resolvedAt).length,
    current: !!generation && generation.specHash === spec.hash,
    smoke: own.some((run) => run.mode === "smoke") || generation?.validation === "smoke_passed",
    fullRuns: own.filter((run) => run.mode === "full").length,
    publishedRuns: published.length,
    figures: published.reduce((count, run) => count + (publications[run.id].statuses?.filter((status) => status.status === "ready").length ?? 0), 0),
  };
}
