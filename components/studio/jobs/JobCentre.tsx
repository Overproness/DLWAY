"use client";

import { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useJobStore, selectJobsForProject } from "@/lib/jobs/jobStore";
import { cancelJob, retryJob, pauseQueue, resumeQueue, getRunnerStats } from "@/lib/jobs/runner";
import type { Job, JobState } from "@/lib/jobs/types";
import { cn } from "@/lib/utils";
import { Dot, FieldLabel, HubButton, HubScreen, HubTopBar, Pill, ProgressBar, Spacer } from "@/components/studio/datahub/ui/hub";
import { formatBytes, formatDuration, formatRelativeTime } from "@/components/studio/datahub/ui/format";

// Job centre — design/DataHub Design.dc.html artboard 14b ("summary rail + queue as a ledger, no
// card stacking"; 14a is superseded). The rail's counts, worker usage and processed bytes are all
// read from the real job store / runner. Two rail elements have no backing system and are shown
// honestly: notification channels other than in-app (only in-app job toasts exist), and the
// inbound throughput figure, which isn't measured anywhere, is omitted.

const LEDGER_COLUMNS = "grid-cols-[26px_minmax(0,1.35fr)_minmax(0,1fr)_210px_120px_150px]";
const RECENT_FINISHED_LIMIT = 5;

const STATE_ORDER: Record<JobState, number> = { running: 0, queued: 1, failed: 2, cancelled: 3, done: 4 };

function isToday(ts: number): boolean {
  return new Date(ts).toDateString() === new Date().toDateString();
}

function isFinished(job: Job): boolean {
  return job.state === "done" || job.state === "cancelled";
}

/** A dataset this job produced or worked on, when its handler records one. */
function datasetIdOf(job: Job): string | null {
  const refs = job.resultRefs as { id?: unknown; folderResult?: { datasetId?: unknown } } | undefined;
  if (typeof refs?.id === "string" && refs.id) return refs.id;
  if (typeof refs?.folderResult?.datasetId === "string") return refs.folderResult.datasetId;
  const input = job.input as { datasetId?: unknown } | undefined;
  return typeof input?.datasetId === "string" ? input.datasetId : null;
}

function subtitleOf(job: Job): string {
  const { unit, done, total } = job.progress;
  if (unit === "bytes" && (total ?? done) > 0) return `${job.kind} · ${formatBytes(total ?? done)}`;
  if (total && total > 0) return `${job.kind} · ${total.toLocaleString()} ${unit}`;
  return job.kind;
}

function StatusMark({ state }: { state: JobState }) {
  if (state === "done") return <span className="text-xs text-hub-success">✓</span>;
  if (state === "cancelled") return <span className="text-xs text-muted-foreground">–</span>;
  if (state === "queued") return <Dot ring size={8} />;
  return <Dot tone={state === "failed" ? "danger" : "warn"} size={8} glow />;
}

export function JobCentre({
  projectId,
  onClose,
  onOpenDataset,
  onOpenAddData,
}: {
  projectId: string;
  onClose?: () => void;
  onOpenDataset?: (datasetId: string) => void;
  onOpenAddData?: () => void;
}) {
  const jobs = useJobStore(useShallow((s) => selectJobsForProject(s, projectId)));
  const removeJob = useJobStore((s) => s.removeJob);
  const updateJob = useJobStore((s) => s.updateJob);
  const [paused, setPaused] = useState(() => getRunnerStats().paused);
  const [showHistory, setShowHistory] = useState(false);
  const [expandedLogs, setExpandedLogs] = useState<Set<string>>(new Set());

  const sorted = useMemo(() => [...jobs].sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || b.updatedAt - a.updatedAt), [jobs]);
  const running = jobs.filter((j) => j.state === "running");
  const queued = jobs.filter((j) => j.state === "queued").sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt);
  const failed = jobs.filter((j) => j.state === "failed");
  const doneToday = jobs.filter((j) => j.state === "done" && isToday(j.updatedAt));
  const doneTodayBytes = doneToday.reduce((sum, j) => sum + (j.progress.unit === "bytes" ? (j.progress.total ?? j.progress.done) : 0), 0);
  const stats = getRunnerStats();
  const maxQueuedPriority = Math.max(0, ...queued.map((j) => j.priority));

  const active = sorted.filter((j) => !isFinished(j));
  const finished = sorted.filter(isFinished);
  const visibleFinished = showHistory ? finished : finished.slice(0, RECENT_FINISHED_LIMIT);
  const hiddenFinished = finished.length - visibleFinished.length;

  const togglePause = () => {
    if (paused) resumeQueue();
    else pauseQueue();
    setPaused(!paused);
  };

  const clearFinished = () => {
    for (const job of jobs) if (job.state === "done" || job.state === "failed" || job.state === "cancelled") removeJob(job.id);
  };

  const toggleLogs = (id: string) =>
    setExpandedLogs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const rail = [
    { value: running.length, label: "running", sub: running.length > 0 ? [...new Set(running.map((j) => j.kind))].join(" · ") : "nothing in flight", tone: "text-primary" },
    { value: queued.length, label: "queued", sub: paused ? "queue paused" : queued[0] ? `next: ${queued[0].title}` : "nothing waiting", tone: "text-foreground/70" },
    { value: failed.length, label: "failed", sub: failed.length > 0 ? "needs your input" : "all clear", tone: "text-hub-danger" },
    {
      value: doneToday.length,
      label: "done today",
      sub: doneTodayBytes > 0 ? `${formatBytes(doneTodayBytes)} processed` : `${doneToday.length} finished`,
      tone: "text-muted-foreground/60",
    },
  ];

  return (
    <HubScreen>
      <HubTopBar size="lg" crumbs={[{ label: "DataHub", onClick: onClose }, { label: "Jobs", strong: true }]} onClose={onClose}>
        <Spacer />
        <HubButton variant="text" className="text-muted-foreground hover:text-foreground" onClick={clearFinished}>
          Clear finished
        </HubButton>
        <HubButton variant="ghost" onClick={togglePause}>
          {paused ? "Resume queue" : "Pause queue"}
        </HubButton>
      </HubTopBar>

      <div className="flex min-h-0 flex-1 items-stretch">
        <aside className="flex w-[340px] shrink-0 flex-col overflow-y-auto border-r border-border/70 py-[34px] pl-10 pr-9">
          <div className="flex items-center gap-2.5">
            <span className="font-display text-[26px] font-bold tracking-[-0.01em]">Queue</span>
            <Dot tone={running.length > 0 ? "warn" : failed.length > 0 ? "danger" : "success"} size={8} glow />
          </div>
          <div className="mt-7 flex flex-col gap-[18px]">
            {rail.map((item) => (
              <div key={item.label} className="flex items-baseline gap-3.5">
                <span className={cn("w-11 font-display text-[34px] font-bold leading-none", item.tone)}>{item.value}</span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-[13px] font-semibold">{item.label}</span>
                  <span className="truncate text-[11px] text-muted-foreground" title={item.sub}>
                    {item.sub}
                  </span>
                </span>
              </div>
            ))}
          </div>
          <div className="mb-5 mt-[26px] h-px bg-border" />
          <div className="font-mono text-[11px] leading-[1.9] text-muted-foreground">
            workers{" "}
            <span className="text-foreground/90">
              {stats.running} of {stats.maxConcurrent} busy
            </span>
            <br />
            queue <span className="text-foreground/90">{paused ? "paused" : "accepting work"}</span>
          </div>
          <div className="mt-auto flex flex-col gap-[9px] pt-8">
            <FieldLabel>notify on finish / fail</FieldLabel>
            <div className="flex flex-wrap gap-1">
              <Pill size="sm" active title="Import jobs raise in-app toasts while you work elsewhere">
                in-app
              </Pill>
              {["email", "slack", "webhook"].map((channel) => (
                <Pill key={channel} size="sm" disabled title={`${channel} notifications aren't available yet`}>
                  {channel}
                </Pill>
              ))}
            </div>
            <span className="text-[11px] leading-[1.55] text-muted-foreground">
              Jobs keep running while you navigate — this queue also lives behind the jobs chip on the DataHub home.
            </span>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto pb-5 pl-10 pr-11 pt-[30px]">
          <div className={cn("grid items-center gap-3.5 border-b border-border pb-2.5 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/70", LEDGER_COLUMNS)}>
            <span />
            <span>job</span>
            <span>detail</span>
            <span>progress</span>
            <span>eta / took</span>
            <span className="text-right">actions</span>
          </div>

          {sorted.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">No jobs yet — uploads, extraction, profiling and transforms show up here.</div>
          ) : (
            [...active, ...visibleFinished].map((job) => {
              const queuePosition = job.state === "queued" ? queued.findIndex((q) => q.id === job.id) : -1;
              const datasetId = datasetIdOf(job);
              const elapsed = job.updatedAt - job.createdAt;
              const pct = job.progress.pct;
              const logsOpen = expandedLogs.has(job.id) || (job.state === "failed" && !expandedLogs.has(`${job.id}:closed`) && job.id === failed[0]?.id);
              const detail =
                job.state === "failed"
                  ? `failed · ${job.attempts} attempt${job.attempts === 1 ? "" : "s"}`
                  : job.state === "queued"
                    ? queuePosition > 0 || running.length > 0
                      ? `queued behind ${queuePosition + running.length} job${queuePosition + running.length === 1 ? "" : "s"}`
                      : "starting next"
                    : job.state === "running"
                      ? (job.progress.stage ?? (job.progress.total ? `${job.progress.done.toLocaleString()} / ${job.progress.total.toLocaleString()} ${job.progress.unit}` : "working…"))
                      : job.state === "cancelled"
                        ? `cancelled · ${formatRelativeTime(job.updatedAt)}`
                        : `done · ${formatRelativeTime(job.updatedAt)}`;
              const eta =
                job.state === "running"
                  ? pct && pct > 0 && pct < 100
                    ? `~${formatDuration((elapsed * (100 - pct)) / pct)} left`
                    : formatDuration(elapsed)
                  : job.state === "queued"
                    ? "—"
                    : formatDuration(elapsed);
              return (
                <div key={job.id} className={cn("border-b border-border/60 py-4 last:border-b-0", isFinished(job) && "opacity-55")}>
                  <div className={cn("grid items-center gap-3.5", LEDGER_COLUMNS)}>
                    <StatusMark state={job.state} />
                    <span className="flex min-w-0 flex-col gap-px">
                      <span className={cn("truncate text-[13.5px] font-semibold", job.state === "queued" && "text-foreground/85")} title={job.title}>
                        {job.kind} · {job.title}
                      </span>
                      <span className="truncate font-mono text-[10.5px] text-muted-foreground">{subtitleOf(job)}</span>
                    </span>
                    <span className={cn("truncate font-mono text-[11px]", job.state === "failed" ? "text-hub-danger" : "text-muted-foreground")} title={detail}>
                      {detail}
                    </span>
                    <span className="flex items-center gap-2.5">
                      {job.state === "running" && pct !== undefined ? (
                        <>
                          <ProgressBar pct={pct} className="flex-1" />
                          <span className="w-9 text-right font-mono text-[11px] text-foreground/90">{Math.round(pct)}%</span>
                        </>
                      ) : job.state === "running" ? (
                        <span className="font-mono text-[11px] text-muted-foreground">working…</span>
                      ) : job.state === "queued" ? (
                        <span className="font-mono text-[11px] text-muted-foreground/70">waiting…</span>
                      ) : job.state === "failed" ? (
                        <span className="font-mono text-[11px] text-muted-foreground/70">—</span>
                      ) : null}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">{eta}</span>
                    <span className="flex items-center justify-end gap-2 text-xs font-semibold">
                      {job.state === "running" && (
                        <button type="button" onClick={() => cancelJob(job.id)} className="text-muted-foreground hover:text-foreground">
                          Cancel
                        </button>
                      )}
                      {job.state === "queued" && (
                        <>
                          <button type="button" onClick={() => updateJob(job.id, { priority: maxQueuedPriority + 1 })} className="text-primary hover:opacity-80">
                            Prioritise
                          </button>
                          <span className="text-muted-foreground/60">·</span>
                          <button type="button" onClick={() => removeJob(job.id)} className="text-muted-foreground hover:text-foreground">
                            Remove
                          </button>
                        </>
                      )}
                      {job.state === "failed" && (
                        <>
                          {job.error?.retryable !== false && (
                            <button type="button" onClick={() => retryJob(job.id)} className="text-primary hover:opacity-80">
                              Retry
                            </button>
                          )}
                          <span className="text-muted-foreground/60">·</span>
                          <button
                            type="button"
                            onClick={() => {
                              if (logsOpen) setExpandedLogs((prev) => new Set([...prev].filter((id) => id !== job.id)).add(`${job.id}:closed`));
                              else toggleLogs(job.id);
                            }}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            Logs {logsOpen ? "▴" : "▾"}
                          </button>
                        </>
                      )}
                      {job.state === "done" &&
                        (datasetId && onOpenDataset ? (
                          <button type="button" onClick={() => onOpenDataset(datasetId)} className="text-muted-foreground hover:text-foreground">
                            {job.kind === "profile" ? "Open profile" : "Open dataset"}
                          </button>
                        ) : (
                          <button type="button" onClick={() => removeJob(job.id)} className="text-muted-foreground hover:text-foreground">
                            Dismiss
                          </button>
                        ))}
                      {job.state === "cancelled" && (
                        <button type="button" onClick={() => removeJob(job.id)} className="text-muted-foreground hover:text-foreground">
                          Dismiss
                        </button>
                      )}
                    </span>
                  </div>
                  {job.state === "failed" && logsOpen && (
                    <div className="ml-10 mt-3 rounded-r-lg border-l-2 border-hub-danger/60 bg-background px-3.5 py-2.5 font-mono text-[11px] leading-[1.7]">
                      <span className="text-hub-danger">ERROR</span> <span className="text-muted-foreground">{job.error?.message ?? "The job failed."}</span>
                      {job.logs
                        .filter((entry) => entry.level !== "info")
                        .slice(-3)
                        .map((entry) => (
                          <div key={entry.timestamp + entry.message} className="text-muted-foreground/80">
                            <span className={entry.level === "error" ? "text-hub-danger" : "text-hub-warn"}>{entry.level}</span> {entry.message}
                          </div>
                        ))}
                      {(job.kind === "import" || job.kind === "extract") && onOpenAddData && (
                        <div>
                          <span className="text-muted-foreground/70">hint </span>
                          <span className="text-foreground/85">
                            {job.error?.retryable === false ? "this error won't go away on retry — " : ""}re-export as .zip / .tar.gz or upload the extracted folder —{" "}
                            <button type="button" onClick={onOpenAddData} className="text-primary hover:underline">
                              open Add data
                            </button>
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {finished.length > RECENT_FINISHED_LIMIT && (
            <button type="button" onClick={() => setShowHistory((v) => !v)} className="mt-auto self-start pt-3 font-mono text-[11px] text-muted-foreground/80 hover:text-foreground">
              {showHistory ? "hide older finished jobs" : `${hiddenFinished} older finished job${hiddenFinished === 1 ? "" : "s"} · view history`}
            </button>
          )}
        </div>
      </div>
    </HubScreen>
  );
}
