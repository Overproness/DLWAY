"use client";

import { useMemo } from "react";
import { Loader2, CheckCircle2, XCircle, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useJobStore, selectJobsForProject } from "@/lib/jobs/jobStore";
import type { Job, JobState } from "@/lib/jobs/types";
import { formatDuration, formatRate } from "@/components/studio/datahub/ui/format";

// Visually and behaviorally matches the ImportQueue.tsx it replaces — same corner, same card
// shape, same icon-per-state, same "done/failed/cancelled only" dismiss button. The difference is
// entirely in the data source: any live Job for this project, not just imports.

const STAGE_FALLBACK: Record<JobState, string> = {
  queued: "Queued…",
  running: "Running…",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

function describeProgress(job: Job): string {
  if (job.state === "failed") return job.error?.message ?? "Job failed";
  if (job.progress.stage) {
    const suffix = job.progress.done > 0 ? ` ${job.progress.done.toLocaleString()}${job.progress.unit === "rows" ? " rows" : ""}` : "";
    const { bytesPerSec, etaSec } = job.progress;
    const rate =
      job.state === "running" && bytesPerSec
        ? ` · ${formatRate(bytesPerSec)}${etaSec !== undefined ? ` · about ${formatDuration(etaSec * 1000)} left` : ""}`
        : "";
    return `${job.progress.stage}${suffix}${rate}`;
  }
  return STAGE_FALLBACK[job.state];
}

export function JobToasts({ projectId }: { projectId: string }) {
  // selectJobsForProject builds a fresh array every call; without useShallow's element-wise
  // comparison, useSyncExternalStore sees a "changed" reference on every store update (even one
  // unrelated to this project) and loops — the same "Maximum update depth exceeded" class of bug
  // documented on useSchemaColumns.ts's own selectors, caught here only by driving this in a
  // real browser (a plain unit test over the selector alone wouldn't render the infinite loop).
  const jobs = useJobStore(useShallow((s) => selectJobsForProject(s, projectId)));
  const removeJob = useJobStore((s) => s.removeJob);
  // Only surface jobs a user would recognize as "import-queue-shaped" background work — a
  // completed/failed gc or sync job popping a toast would be noise, not useful feedback.
  const visible = useMemo(
    () => jobs.filter((j) => j.kind === "import" || j.kind === "extract" || j.kind === "convert"),
    [jobs],
  );

  if (visible.length === 0) return null;

  return (
    <div className="absolute bottom-3 right-3 z-40 flex max-h-[60vh] w-72 flex-col gap-1.5 overflow-y-auto">
      {visible.map((job) => (
        <div
          key={job.id}
          className="flex items-center gap-2 rounded-md border border-studio-border bg-studio-panel px-2.5 py-2 text-xs shadow-lg"
        >
          {job.state === "done" ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
          ) : job.state === "failed" ? (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
          ) : (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{job.title}</p>
            <p className="truncate text-[10px] text-muted-foreground">{describeProgress(job)}</p>
          </div>
          {(job.state === "done" || job.state === "failed" || job.state === "cancelled") && (
            <button
              onClick={() => removeJob(job.id)}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-muted"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
