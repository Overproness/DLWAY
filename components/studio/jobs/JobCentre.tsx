"use client";

import { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  Loader2,
  CheckCircle2,
  XCircle,
  Circle,
  MinusCircle,
  Upload,
  Archive,
  RefreshCw,
  BarChart3,
  Wand2,
  Download,
  FolderSync,
  Trash2,
} from "lucide-react";
import { useJobStore, selectJobsForProject } from "@/lib/jobs/jobStore";
import { cancelJob, retryJob, pauseQueue, resumeQueue, getRunnerStats } from "@/lib/jobs/runner";
import type { Job, JobKind, JobState } from "@/lib/jobs/types";

// Follows design/DataHub Design.dc.html artboard 14b ("job centre v2 — summary rail + queue as a
// ledger, no card stacking"; 14a is marked superseded in that same file). Layout, information
// architecture, and the ledger's column grid are taken directly from 14b. Two sidebar elements
// from the mockup are deliberately NOT reproduced rather than faked: the notify-on-finish
// channel chips (in-app/email/slack/webhook — no notification system exists yet) and the
// "inbound MB/s" throughput figure (no such telemetry is tracked). "workers N of M busy" is kept
// because it's real — lib/jobs/runner.ts already tracks exactly that.

const KIND_ICON: Record<JobKind, typeof Upload> = {
  import: Upload,
  extract: Archive,
  convert: RefreshCw,
  profile: BarChart3,
  transform: Wand2,
  export: Download,
  sync: FolderSync,
  gc: Trash2,
};

const STATE_ORDER: Record<JobState, number> = {
  running: 0,
  queued: 1,
  failed: 2,
  cancelled: 3,
  done: 4,
};

function isToday(ts: number): boolean {
  const d = new Date(ts);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return `${minutes}m ${seconds}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function StatusDot({ state }: { state: JobState }) {
  switch (state) {
    case "running":
      return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />;
    case "queued":
      return <Circle className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" />;
    case "failed":
      return <XCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />;
    case "cancelled":
      return <MinusCircle className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" />;
    case "done":
      return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />;
  }
}

function JobRow({ job }: { job: Job }) {
  const Icon = KIND_ICON[job.kind];
  const removeJob = useJobStore((s) => s.removeJob);
  const bumpPriority = useJobStore((s) => s.updateJob);
  // A primitive return value compares fine with the default Object.is equality — no useShallow
  // needed here (that's only for selectors returning a fresh array/object each call).
  const maxQueuedPriority = useJobStore((s) =>
    Math.max(0, ...Object.values(s.jobs).filter((j) => j.state === "queued").map((j) => j.priority)),
  );

  const isTerminal = job.state === "done" || job.state === "failed" || job.state === "cancelled";
  // job.updatedAt, not Date.now() — an impure call during render — and it's bumped by every
  // progress report anyway, so a running job's figure stays reasonably fresh without one.
  const elapsedMs = job.updatedAt - job.createdAt;

  return (
    <div className={`border-b border-studio-border py-3 ${job.state === "done" ? "opacity-60" : ""}`}>
      <div className="grid grid-cols-[20px_1.35fr_1fr_180px_100px_140px] items-center gap-3">
        <StatusDot state={job.state} />
        <div className="flex min-w-0 items-center gap-2">
          <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-[13px] font-semibold">{job.title}</span>
            <span className="truncate font-mono text-[10.5px] text-muted-foreground">{job.kind}</span>
          </div>
        </div>
        <span className="truncate font-mono text-[11px] text-muted-foreground">
          {job.state === "failed" ? job.error?.message ?? "Failed" : (job.progress.stage ?? "—")}
        </span>
        {job.state === "running" || job.state === "queued" ? (
          job.progress.pct !== undefined ? (
            <div className="flex items-center gap-2">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary" style={{ width: `${job.progress.pct}%` }} />
              </div>
              <span className="font-mono text-[11px] text-foreground/80">{Math.round(job.progress.pct)}%</span>
            </div>
          ) : (
            <span className="font-mono text-[11px] text-muted-foreground">{job.state === "queued" ? "queued" : "…"}</span>
          )
        ) : (
          <span />
        )}
        <span className="font-mono text-[11px] text-muted-foreground">{formatDuration(elapsedMs)}</span>
        <div className="flex justify-end gap-3 text-[12px] font-semibold">
          {job.state === "running" && (
            <button onClick={() => cancelJob(job.id)} className="text-muted-foreground hover:text-foreground">
              Cancel
            </button>
          )}
          {job.state === "queued" && (
            <>
              <button
                onClick={() => bumpPriority(job.id, { priority: maxQueuedPriority + 1 })}
                className="text-primary hover:opacity-80"
              >
                Prioritise
              </button>
              <button onClick={() => removeJob(job.id)} className="text-muted-foreground hover:text-foreground">
                Remove
              </button>
            </>
          )}
          {job.state === "failed" && (
            <button onClick={() => retryJob(job.id)} className="text-primary hover:opacity-80">
              Retry
            </button>
          )}
          {isTerminal && (
            <button onClick={() => removeJob(job.id)} className="text-muted-foreground hover:text-foreground">
              Dismiss
            </button>
          )}
        </div>
      </div>
      {job.state === "failed" && job.error && (
        <div className="ml-8 mt-2 rounded-r-md border-l-2 border-destructive/60 bg-muted/40 px-3 py-2 font-mono text-[11px] leading-relaxed">
          <span className="text-destructive">ERROR</span> <span className="text-muted-foreground">{job.error.message}</span>
          {!job.error.retryable && <div className="text-muted-foreground/70">not retryable</div>}
        </div>
      )}
    </div>
  );
}

export function JobCentre({ projectId }: { projectId: string }) {
  const jobs = useJobStore(useShallow((s) => selectJobsForProject(s, projectId)));
  const clearFinished = useJobStore((s) => s.removeJob);
  const [paused, setPaused] = useState(false);

  const sorted = useMemo(
    () => [...jobs].sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || b.updatedAt - a.updatedAt),
    [jobs],
  );

  const running = jobs.filter((j) => j.state === "running").length;
  const queued = jobs.filter((j) => j.state === "queued").length;
  const failed = jobs.filter((j) => j.state === "failed").length;
  const doneToday = jobs.filter((j) => j.state === "done" && isToday(j.updatedAt));
  const doneTodayBytes = doneToday.reduce((sum, j) => sum + (j.progress.unit === "bytes" ? j.progress.done : 0), 0);
  const stats = getRunnerStats();

  const handleClearFinished = () => {
    for (const j of jobs) if (j.state === "done" || j.state === "failed" || j.state === "cancelled") clearFinished(j.id);
  };
  const handleTogglePause = () => {
    if (paused) resumeQueue();
    else pauseQueue();
    setPaused(!paused);
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-studio-border bg-studio-panel">
      <div className="flex h-11 shrink-0 items-center gap-3 border-b border-studio-border px-4">
        <span className="text-[13px] font-semibold">Jobs</span>
        <div className="flex-1" />
        <button onClick={handleClearFinished} className="text-[12px] text-muted-foreground hover:text-foreground">
          Clear finished
        </button>
        <button
          onClick={handleTogglePause}
          className="rounded-md border border-studio-border px-3 py-1 text-[12px] font-semibold hover:bg-studio-line-highlight/50"
        >
          {paused ? "Resume queue" : "Pause queue"}
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-stretch">
        <div className="flex w-64 shrink-0 flex-col gap-0 border-r border-studio-border px-6 py-7">
          <div className="flex items-center gap-2">
            <span className="text-xl font-bold tracking-tight">Queue</span>
            {running > 0 && <span className="h-2 w-2 rounded-full bg-primary" />}
          </div>
          <div className="mt-6 flex flex-col gap-4">
            <div className="flex items-baseline gap-3">
              <span className="w-9 font-bold text-primary" style={{ fontSize: 28 }}>{running}</span>
              <div className="flex flex-col">
                <span className="text-[13px] font-semibold">running</span>
              </div>
            </div>
            <div className="flex items-baseline gap-3">
              <span className="w-9 font-bold text-foreground/70" style={{ fontSize: 28 }}>{queued}</span>
              <span className="text-[13px] font-semibold">queued</span>
            </div>
            <div className="flex items-baseline gap-3">
              <span className="w-9 font-bold text-destructive" style={{ fontSize: 28 }}>{failed}</span>
              <span className="text-[13px] font-semibold">failed</span>
            </div>
            <div className="flex items-baseline gap-3">
              <span className="w-9 font-bold text-muted-foreground" style={{ fontSize: 28 }}>{doneToday.length}</span>
              <div className="flex flex-col">
                <span className="text-[13px] font-semibold text-muted-foreground">done today</span>
                {doneTodayBytes > 0 && (
                  <span className="text-[11px] text-muted-foreground/70">{(doneTodayBytes / 1e9).toFixed(1)} GB processed</span>
                )}
              </div>
            </div>
          </div>
          <div className="my-5 h-px bg-studio-border" />
          <div className="font-mono text-[11px] leading-relaxed text-muted-foreground">
            workers <span className="text-foreground/80">{stats.running} of {stats.maxConcurrent} busy</span>
          </div>
          <div className="mt-auto pt-6 text-[11px] leading-relaxed text-muted-foreground">
            Jobs keep running while you navigate.
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto px-6 py-5">
          <div className="grid grid-cols-[20px_1.35fr_1fr_180px_100px_140px] gap-3 border-b border-studio-border pb-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            <span />
            <span>job</span>
            <span>detail</span>
            <span>progress</span>
            <span>took</span>
            <span className="text-right">actions</span>
          </div>
          {sorted.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-[12px] text-muted-foreground">No jobs yet</div>
          ) : (
            sorted.map((job) => <JobRow key={job.id} job={job} />)
          )}
        </div>
      </div>
    </div>
  );
}
