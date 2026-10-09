"use client";

// Versions & diff — design artboard 12b ("timeline as a graph · diff as a ledger, not boxes"; 12a
// is superseded). Rendered as the profile screen's Versions tab; its Pin / Promote / Rollback
// actions portal into that screen's top bar, where the design puts them.
//
// The diff is lib/dataHub/versionDiff.ts: files (added / removed / changed by content hash), schema
// at column-name level (no per-version column type model exists, so "age: int64 → int8" style type
// changes can't be shown), stats drift (only when both versions have a cached profile — says so
// otherwise), and the recipe that produced the newer version. Promote and Rollback are the same
// real mutation (point the dataset's current version at an existing one); which label is enabled
// depends on direction. The pin is stored and displayed; nothing downstream resolves against it yet.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { computeVersionDiff, type VersionDiff } from "@/lib/dataHub/versionDiff";
import type { DatasetVersion } from "@/lib/dataHub/model/types";
import { cn } from "@/lib/utils";
import { Callout, CenterMessage, HubButton, Tag } from "./ui/hub";
import { formatBytes, formatCompact, formatNumber, formatPctDelta, formatVersionDate } from "./ui/format";

function describeVersion(version: DatasetVersion): string {
  if (version.label) return version.label;
  switch (version.createdBy) {
    case "import":
      return version.parentVersionId ? "re-import" : `original upload · ${formatBytes(version.stats.totalBytes)}`;
    case "transform":
      return "transform recipe applied";
    case "prepflow":
      return "PrepFlow output";
    case "sync":
      return "upstream sync";
    default:
      return "structure / manual change";
  }
}

export function VersionsPanel({
  datasetId,
  actionsSlot,
  onOpenColumns,
}: {
  datasetId: string;
  /** Top-bar element to portal the Pin / Promote / Rollback buttons into; rendered inline when absent. */
  actionsSlot?: HTMLElement | null;
  /** Shown as "Open vN profile →" when the compared version is the current one. */
  onOpenColumns?: () => void;
}) {
  const dataset = useDatasetStore((s) => s.datasets[datasetId]);
  const loadVersionHistory = useDatasetStore((s) => s.loadVersionHistory);
  const promoteVersion = useDatasetStore((s) => s.promoteVersion);
  const setPinnedVersion = useDatasetStore((s) => s.setPinnedVersion);

  const [history, setHistory] = useState<DatasetVersion[]>([]);
  const [toId, setToId] = useState<string | null>(null);
  const [fromId, setFromId] = useState<string | null>(null);
  const [diff, setDiff] = useState<VersionDiff | null>(null);
  const [diffKey, setDiffKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!dataset) return;
    let cancelled = false;
    void loadVersionHistory(dataset.id).then((h) => {
      if (!cancelled) setHistory(h);
    });
    return () => {
      cancelled = true;
    };
    // `dataset` (not just its id): re-runs after a promote/rollback or a new Transform version.
  }, [dataset, loadVersionHistory]);

  const sortedHistory = useMemo(() => [...history].sort((a, b) => b.versionNumber - a.versionNumber), [history]);

  // Seed the selection once history arrives — adjust-state-during-render, not an effect.
  if (dataset && sortedHistory.length > 0 && toId === null) {
    const current = sortedHistory.find((v) => v.id === dataset.currentVersionId) ?? sortedHistory[0];
    setToId(current.id);
    setFromId(current.parentVersionId ?? sortedHistory.find((v) => v.versionNumber < current.versionNumber)?.id ?? null);
  }

  useEffect(() => {
    if (!toId || !fromId || toId === fromId) return;
    const to = history.find((v) => v.id === toId);
    const from = history.find((v) => v.id === fromId);
    if (!to || !from) return;
    let cancelled = false;
    void computeVersionDiff(from, to).then((d) => {
      if (!cancelled) {
        setDiff(d);
        setDiffKey(`${from.id}:${to.id}`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [toId, fromId, history]);

  const pairKey = toId && fromId && toId !== fromId ? `${fromId}:${toId}` : null;
  const shownDiff = diff && diffKey === pairKey ? diff : null;
  const diffLoading = pairKey !== null && diffKey !== pairKey;

  const toVersion = history.find((v) => v.id === toId) ?? null;
  const currentVersion = dataset ? (history.find((v) => v.id === dataset.currentVersionId) ?? null) : null;
  const isToCurrent = !!toVersion && toVersion.id === dataset?.currentVersionId;
  const isPinned = !!toVersion && dataset?.pinnedVersionId === toVersion.id;
  const isNewer = !!toVersion && !!currentVersion && toVersion.versionNumber > currentVersion.versionNumber;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    try {
      await action();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (!dataset) return null;

  const actions = (
    <>
      <HubButton
        variant="ghost"
        disabled={busy || !toVersion}
        onClick={() => void run(() => setPinnedVersion(dataset.id, isPinned ? null : toVersion!.id))}
        className={cn(isPinned && "border-hub-warn/45 text-hub-warn")}
        title="Record this version as the one training should use"
      >
        📌 {isPinned ? `Unpin v${toVersion?.versionNumber}` : "Pin for training"}
      </HubButton>
      <HubButton variant="ghost" disabled={busy || !toVersion || isToCurrent || !isNewer} onClick={() => void run(() => promoteVersion(dataset.id, toVersion!))} title={isNewer ? `Make v${toVersion?.versionNumber} current` : "Select a version newer than the current one"}>
        Promote
      </HubButton>
      <HubButton
        variant="ghost"
        disabled={busy || !toVersion || isToCurrent || isNewer}
        onClick={() => void run(() => promoteVersion(dataset.id, toVersion!))}
        className="text-hub-danger"
        title={!isToCurrent && !isNewer ? `Roll the dataset back to v${toVersion?.versionNumber}` : "Select a version older than the current one"}
      >
        Rollback
      </HubButton>
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 items-stretch overflow-hidden">
      {actionsSlot ? createPortal(actions, actionsSlot) : null}

      {/* ── Timeline ── */}
      <div className="flex w-[430px] shrink-0 flex-col overflow-y-auto border-r border-border/70 pb-7 pl-10 pr-9 pt-9">
        {sortedHistory.length === 0 && <span className="text-xs text-muted-foreground">Loading history…</span>}
        {sortedHistory.map((v, i) => {
          const isTo = v.id === toId;
          const isFrom = v.id === fromId;
          const isCurrent = v.id === dataset.currentVersionId;
          const last = i === sortedHistory.length - 1;
          const major = isTo || isFrom;
          return (
            <div key={v.id} className="group flex gap-5">
              <div className="flex w-[18px] shrink-0 flex-col items-center">
                <button
                  type="button"
                  onClick={() => setToId(v.id)}
                  aria-label={`Compare to v${v.versionNumber}`}
                  className={cn(
                    "shrink-0 rounded-full",
                    isTo
                      ? "hub-gradient mt-[5px] h-3.5 w-3.5 shadow-[0_0_16px_hsl(var(--primary)/0.7)]"
                      : isFrom
                        ? "mt-[5px] h-3.5 w-3.5 border-2 border-primary bg-background"
                        : "mt-1.5 h-2.5 w-2.5 border-2 border-muted-foreground/40 bg-background",
                  )}
                />
                {!last && <span className={cn("w-0.5 flex-1", isTo ? "bg-gradient-to-b from-primary to-primary/60" : "bg-border")} />}
              </div>
              <div className={cn("min-w-0 flex-1", !last && "pb-[34px]")}>
                <div className="flex items-baseline gap-2.5">
                  <button type="button" onClick={() => setToId(v.id)} className={cn("font-display font-bold", major ? "text-[21px]" : "text-[17px] font-semibold text-muted-foreground", isFrom && !isTo && "text-foreground/85")}>
                    v{v.versionNumber}
                  </button>
                  <span className={cn(major ? "text-[12.5px] text-muted-foreground" : "text-xs text-muted-foreground/80")}>{formatVersionDate(v.createdAt)}</span>
                  {isFrom && !isTo ? (
                    <span className="ml-auto font-mono text-[10px] text-primary">compare base</span>
                  ) : !isTo ? (
                    <button type="button" onClick={() => setFromId(v.id)} className="ml-auto hidden font-mono text-[10px] text-muted-foreground hover:text-primary group-hover:inline">
                      set as base
                    </button>
                  ) : null}
                </div>
                <div className={cn("mt-[3px]", major ? "text-[13px] text-foreground/85" : "text-[12.5px] text-muted-foreground")}>
                  {v.recipeRef ? (
                    <>
                      transform <span className="text-primary">recipe</span> · {describeVersion(v)}
                    </>
                  ) : (
                    describeVersion(v)
                  )}
                </div>
                {(isCurrent || dataset.pinnedVersionId === v.id || v.status !== "ready") && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {isCurrent && (
                      <Tag tone="accent" filled className="border-transparent">
                        current
                      </Tag>
                    )}
                    {dataset.pinnedVersionId === v.id && (
                      <Tag tone="warn" filled className="border-transparent">
                        📌 pinned for training
                      </Tag>
                    )}
                    {v.status === "failed" && <Tag tone="danger">failed</Tag>}
                    {v.status === "building" && <Tag tone="warn">building…</Tag>}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div className="mt-auto pt-6 text-[11.5px] leading-relaxed text-muted-foreground/80">
          Versions are immutable. Unchanged files are shared across versions — content-addressed, nothing is duplicated.
        </div>
      </div>

      {/* ── Diff ledger ── */}
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto pb-6 pl-11 pr-12 pt-[34px]">
        {!actionsSlot && <div className="mb-4 flex flex-wrap justify-end gap-2">{actions}</div>}
        {actionError && (
          <Callout tone="danger" className="mb-4">
            {actionError}
          </Callout>
        )}

        <div className="flex flex-wrap items-end gap-[26px]">
          <span className="flex items-end gap-3">
            <VersionSelect
              caption="Compare from"
              hint="The older version to measure changes against"
              emptyLabel="No earlier version"
              value={fromId}
              versions={sortedHistory.filter((v) => v.id !== toId)}
              currentId={dataset.currentVersionId}
              onChange={setFromId}
            />
            <span className="pb-1.5 font-display text-2xl text-primary" aria-label="to">
              →
            </span>
            <VersionSelect
              caption="Compare to"
              hint="The version whose changes are shown below"
              emptyLabel="No versions yet"
              value={toId}
              versions={sortedHistory}
              currentId={dataset.currentVersionId}
              onChange={setToId}
            />
          </span>
          <div className="flex-1" />
          {shownDiff?.rowsBefore != null && shownDiff.rowsAfter != null && (
            <DeltaStat label="rows" value={formatCompact(shownDiff.rowsAfter)} before={shownDiff.rowsBefore} after={shownDiff.rowsAfter} />
          )}
          {shownDiff?.qualityBefore != null && shownDiff.qualityAfter != null && (
            <DeltaStat
              label="quality"
              value={String(shownDiff.qualityAfter)}
              delta={shownDiff.qualityAfter === shownDiff.qualityBefore ? "±0" : `${shownDiff.qualityAfter > shownDiff.qualityBefore ? "▲ +" : "▼ −"}${Math.abs(shownDiff.qualityAfter - shownDiff.qualityBefore)}`}
              good={shownDiff.qualityAfter >= shownDiff.qualityBefore}
            />
          )}
          {shownDiff && (
            <DeltaStat
              label="size"
              value={formatBytes(shownDiff.sizeAfterBytes)}
              delta={shownDiff.sizeAfterBytes === shownDiff.sizeBeforeBytes ? "±0" : `${shownDiff.sizeAfterBytes > shownDiff.sizeBeforeBytes ? "+" : "−"}${formatBytes(Math.abs(shownDiff.sizeAfterBytes - shownDiff.sizeBeforeBytes))}`}
              neutral
            />
          )}
        </div>
        <div className="mt-[22px] h-px bg-border" />

        {sortedHistory.length === 1 ? (
          <CenterMessage>Only one version so far — Transform, a structure change or a re-import creates the next one.</CenterMessage>
        ) : diffLoading ? (
          <CenterMessage>Computing diff…</CenterMessage>
        ) : !shownDiff ? (
          <CenterMessage>Pick two different versions to compare.</CenterMessage>
        ) : (
          <>
            <LedgerRow label="files">
              {shownDiff.files.length === 0 ? (
                <Muted>no file changes</Muted>
              ) : (
                shownDiff.files.slice(0, 12).map((f) => (
                  <span key={f.path} className="flex gap-3">
                    <Sign kind={f.kind} />
                    <span className={cn("min-w-0 truncate", f.kind === "removed" ? "text-muted-foreground line-through decoration-muted-foreground/50" : "text-foreground/90")}>{f.path}</span>
                    <span className="shrink-0 text-muted-foreground/70">{formatBytes(f.sizeBytes)}</span>
                  </span>
                ))
              )}
              {shownDiff.files.length > 12 && <Muted>+ {shownDiff.files.length - 12} more files</Muted>}
            </LedgerRow>
            <LedgerRow label="schema">
              {shownDiff.schema.length === 0 ? (
                <Muted>no column changes</Muted>
              ) : (
                shownDiff.schema.map((s) => (
                  <span key={s.column} className="flex gap-3">
                    <Sign kind={s.kind} />
                    <span className={cn(s.kind === "removed" ? "text-muted-foreground line-through decoration-muted-foreground/50" : "text-foreground/90")}>{s.column}</span>
                    <span className="text-muted-foreground/70">{s.kind === "added" ? "new column" : "dropped"}</span>
                  </span>
                ))
              )}
            </LedgerRow>
            <LedgerRow label="stats drift">
              {!shownDiff.statsDriftAvailable ? (
                <Muted>needs a cached profile of both v{shownDiff.from.versionNumber} and v{shownDiff.to.versionNumber} — profile each (Re-profile) to compare</Muted>
              ) : shownDiff.statsDrift.length === 0 ? (
                <Muted>no meaningful drift</Muted>
              ) : (
                shownDiff.statsDrift.map((s) => {
                  const meanShift = s.meanBefore !== undefined && s.meanAfter !== undefined ? formatPctDelta(s.meanBefore, s.meanAfter) : "";
                  const drifted = s.meanBefore !== undefined && s.meanAfter !== undefined && Math.abs((s.meanAfter - s.meanBefore) / (s.meanBefore || 1)) > 0.05;
                  return (
                    <span key={s.column} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span className={cn("w-3 shrink-0", drifted ? "text-hub-warn" : "text-hub-success")}>{drifted ? "⚠" : "✓"}</span>
                      <span className="text-foreground/90">{s.column}</span>
                      {s.meanBefore !== undefined && s.meanAfter !== undefined && (
                        <span className="text-muted-foreground">
                          mean {formatNumber(s.meanBefore)} → {formatNumber(s.meanAfter)}
                        </span>
                      )}
                      {meanShift && <span className={drifted ? "text-hub-warn" : "text-muted-foreground"}>{meanShift}</span>}
                      {s.missingPctBefore !== s.missingPctAfter && (
                        <span className="text-muted-foreground">
                          missing {s.missingPctBefore}% → {s.missingPctAfter}%
                        </span>
                      )}
                      {drifted && <span className="font-sans text-[10.5px] text-muted-foreground/80">check before retraining</span>}
                    </span>
                  );
                })
              )}
            </LedgerRow>
            <LedgerRow label="recipe" last>
              {shownDiff.recipeSteps === null ? (
                <Muted>v{shownDiff.to.versionNumber} wasn&apos;t produced by a transform recipe</Muted>
              ) : shownDiff.recipeSteps.length === 0 ? (
                <Muted>empty recipe</Muted>
              ) : (
                shownDiff.recipeSteps.map(({ step }) => (
                  <span key={step.id} className="flex gap-3">
                    <span className={cn("w-3 shrink-0", step.enabled ? "text-hub-success" : "text-muted-foreground")}>{step.enabled ? "+" : "○"}</span>
                    <span className={step.enabled ? "text-foreground/90" : "text-muted-foreground"}>{step.label ?? step.transformId}</span>
                    {!step.enabled && <span className="text-muted-foreground/70">disabled</span>}
                  </span>
                ))
              )}
            </LedgerRow>
          </>
        )}

        <div className="mt-auto flex items-center gap-2.5 pt-4">
          <span className="text-primary">◈</span>
          <span className="text-xs text-muted-foreground">Pin the version training should read — new versions never replace a pin silently.</span>
          <div className="flex-1" />
          {isToCurrent && onOpenColumns && (
            <HubButton variant="text" onClick={onOpenColumns}>
              Open v{toVersion?.versionNumber} profile →
            </HubButton>
          )}
        </div>
      </div>
    </div>
  );
}

function VersionSelect({
  caption,
  hint,
  emptyLabel,
  value,
  versions,
  currentId,
  onChange,
}: {
  caption: string;
  hint: string;
  emptyLabel: string;
  value: string | null;
  versions: DatasetVersion[];
  currentId: string;
  onChange: (id: string) => void;
}) {
  const selected = versions.find((v) => v.id === value);
  return (
    <label className="flex flex-col gap-1" title={hint}>
      <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/80">{caption}</span>
      <span className={cn("relative inline-flex min-w-[120px] items-center gap-2 rounded-lg border px-3 py-1.5", selected ? "cursor-pointer border-border bg-foreground/[0.03] hover:border-primary/50" : "border-dashed border-border/70")}>
        {selected ? (
          <>
            <span className="font-display text-[26px] font-bold leading-none tracking-[-0.01em]">v{selected.versionNumber}</span>
            {selected.id === currentId && <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-primary">current</span>}
            <ChevronDown className="ml-auto h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <select value={value ?? ""} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label={`${caption}: choose a version`}>
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.versionNumber} · {formatVersionDate(v.createdAt)}
                  {v.id === currentId ? " · current" : ""}
                </option>
              ))}
            </select>
          </>
        ) : (
          <span className="py-1 text-[13px] text-muted-foreground">{emptyLabel}</span>
        )}
      </span>
    </label>
  );
}

function DeltaStat({
  label,
  value,
  before,
  after,
  delta,
  good,
  neutral,
}: {
  label: string;
  value: string;
  before?: number;
  after?: number;
  delta?: string;
  good?: boolean;
  neutral?: boolean;
}) {
  const shown = delta ?? (before !== undefined && after !== undefined ? formatPctDelta(before, after) : "");
  const positive = good ?? (before !== undefined && after !== undefined ? after >= before : true);
  return (
    <span className="flex flex-col gap-px">
      <span className="font-mono text-[17px] text-foreground">
        {value} {shown && <span className={cn("text-[11px]", neutral ? "text-muted-foreground" : positive ? "text-hub-success" : "text-hub-danger")}>{shown}</span>}
      </span>
      <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground/80">{label}</span>
    </span>
  );
}

function LedgerRow({ label, children, last }: { label: string; children: ReactNode; last?: boolean }) {
  return (
    <div className={cn("grid grid-cols-[130px_minmax(0,1fr)] gap-3.5 py-[18px]", !last && "border-b border-border/60")}>
      <span className="pt-0.5 font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground/80">{label}</span>
      <div className="flex min-w-0 flex-col gap-[7px] font-mono text-[12.5px]">{children}</div>
    </div>
  );
}

function Sign({ kind }: { kind: "added" | "removed" | "changed" }) {
  return <span className={cn("w-3 shrink-0", kind === "added" ? "text-hub-success" : kind === "removed" ? "text-hub-danger" : "text-muted-foreground")}>{kind === "added" ? "+" : kind === "removed" ? "−" : "~"}</span>;
}

function Muted({ children }: { children: ReactNode }) {
  return <span className="font-sans text-[12px] text-muted-foreground">{children}</span>;
}
