"use client";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, LayoutGrid, List, Search } from "lucide-react";
import { CenterMessage, Dot, HubButton, LoadingMessage, Pill } from "@/components/studio/datahub/ui/hub";
import { formatRelativeTime } from "@/components/studio/datahub/ui/format";
import { definitionStatus, hasPinnedDrift, listDefinitionsByProject, type PipelineDefinitionStatus } from "@/lib/pipelines/definitions/revisionStore";
import { queryRunsByProject } from "@/lib/pipelines/runs/store";
import { describeTrigger } from "@/lib/pipelines/triggers";
import type { PipelineDefinition, PipelineRun, PipelineRunStatus } from "@/lib/pipelines/types";
import { cn } from "@/lib/utils";
import { CleanUpHistoryButton, PipelineActions } from "./PipelineActions";
import { FolderMirrorButton } from "./FolderMirrorDialog";
import { ImportPipelineButton } from "./PortabilityActions";
import { TablesButton } from "./TablesDialog";

const STATUS_TONE: Record<PipelineRunStatus, "accent" | "neutral" | "success" | "warn" | "danger"> = {
  queued: "neutral",
  validating: "neutral",
  running: "accent",
  cancelling: "warn",
  succeeded: "success",
  succeeded_with_warnings: "warn",
  gated: "warn",
  failed: "danger",
  cancelled: "neutral",
  interrupted: "danger",
  blocked: "warn",
};

type StatusFilter = "all" | "running" | "succeeded" | "failed";

interface PipelinesLibraryProps {
  projectId: string;
  /** Omit the id to open a brand-new pipeline. */
  onOpen: (definitionId?: string) => void;
}

/** Pipelines' own library screen — modeled on DataHubHome's visual vocabulary (hub.tsx primitives,
 *  grid/list toggle, search + filter pills) but NOT its structure: no collections/trash/archive
 *  apparatus exists for pipelines, so this is a plain, self-contained list rather than an import of
 *  DataHub's own component (which statically pulls in DataHub-specific stores). */
export function PipelinesLibrary({ projectId, onOpen }: PipelinesLibraryProps) {
  const [definitions, setDefinitions] = useState<PipelineDefinition[]>([]);
  const [latestRun, setLatestRun] = useState<Record<string, PipelineRun>>({});
  // Published pipelines whose model graph or PrepFlow workflow has changed since they were published.
  const [drifted, setDrifted] = useState<Set<string>>(new Set());
  // Derived, not a separate boolean: avoids a synchronous setState(true) at the top of the effect
  // below (which re-firing on a projectId change would need, to re-show the spinner) by instead
  // comparing what's loaded against what's currently asked for.
  const [loadedForProjectId, setLoadedForProjectId] = useState<string | null>(null);
  const loading = loadedForProjectId !== projectId;
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  // Bumped after a copy, a delete or a cleanup so the list is read again.
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [defs, runs] = await Promise.all([listDefinitionsByProject(projectId), queryRunsByProject(projectId)]);
      const driftFlags = await Promise.all(defs.map((d) => hasPinnedDrift(d).catch(() => false)));
      if (cancelled) return;
      setDrifted(new Set(defs.filter((_, i) => driftFlags[i]).map((d) => d.id)));
      const latest: Record<string, PipelineRun> = {};
      for (const run of runs) {
        const existing = latest[run.definitionId];
        if (!existing || run.createdAt > existing.createdAt) latest[run.definitionId] = run;
      }
      setDefinitions(defs.filter((d) => !d.archived).sort((a, b) => b.updatedAt - a.updatedAt));
      setLatestRun(latest);
      setLoadedForProjectId(projectId);
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, reloadKey]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return definitions.filter((d) => {
      if (q && !d.name.toLowerCase().includes(q)) return false;
      const run = latestRun[d.id];
      if (status === "running") return run?.status === "running" || run?.status === "queued" || run?.status === "validating" || run?.status === "cancelling";
      if (status === "failed") return run?.status === "failed" || run?.status === "interrupted" || run?.status === "blocked";
      if (status === "succeeded") return run?.status === "succeeded" || run?.status === "succeeded_with_warnings";
      return true;
    });
  }, [definitions, latestRun, search, status]);

  if (loading) {
    return (
      <div className="hub-surface flex h-full flex-1 items-center justify-center">
        <LoadingMessage>Loading pipelines…</LoadingMessage>
      </div>
    );
  }

  return (
    <div className="hub-surface flex h-full min-h-0 flex-1 flex-col text-foreground">
      <div className="flex flex-wrap items-center gap-3 px-[18px] py-4">
        <span className="font-display text-xl font-semibold">Pipelines</span>
        <span className="text-xs text-muted-foreground">
          {rows.length === definitions.length ? definitions.length : `${rows.length} of ${definitions.length}`} pipeline{definitions.length === 1 ? "" : "s"}
        </span>
        <div className="flex-1" />
        <label className="flex w-[260px] items-center gap-2 rounded-lg border border-border bg-foreground/[0.04] px-2.5 py-[5px]">
          <Search className="h-3 w-3 shrink-0 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search pipelines…"
            className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
          />
        </label>
        <ImportPipelineButton projectId={projectId} onImported={() => setReloadKey((k) => k + 1)} onOpen={onOpen} />
        <TablesButton projectId={projectId} onOpen={onOpen} />
        <FolderMirrorButton projectId={projectId} onChanged={() => setReloadKey((k) => k + 1)} />
        <CleanUpHistoryButton projectId={projectId} onChanged={() => setReloadKey((k) => k + 1)} />
        <HubButton variant="gradient" size="md" onClick={() => onOpen()} className="px-3.5 py-1.5 text-[12.5px]">
          ＋ New pipeline
        </HubButton>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 px-[18px]">
        <Pill active={status === "all"} onClick={() => setStatus("all")}>
          All
        </Pill>
        <Pill active={status === "running"} onClick={() => setStatus("running")}>
          Running
        </Pill>
        <Pill active={status === "succeeded"} onClick={() => setStatus("succeeded")}>
          Succeeded
        </Pill>
        <Pill active={status === "failed"} onClick={() => setStatus("failed")}>
          Failed
        </Pill>
        <div className="flex-1" />
        <span className="flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
          view:
          <button type="button" onClick={() => setLayout("grid")} className={cn("flex items-center gap-1 px-1", layout === "grid" ? "font-semibold text-foreground" : "hover:text-foreground")}>
            <LayoutGrid className="h-3 w-3" /> grid
          </button>
          |
          <button type="button" onClick={() => setLayout("list")} className={cn("flex items-center gap-1 px-1", layout === "list" ? "font-semibold text-foreground" : "hover:text-foreground")}>
            <List className="h-3 w-3" /> list
          </button>
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-[18px] py-4">
        {rows.length === 0 ? (
          <CenterMessage>
            {definitions.length === 0 ? "No pipelines yet — create one to orchestrate datasets, recipes, and PrepFlow workflows." : "No pipelines match these filters."}
          </CenterMessage>
        ) : layout === "grid" ? (
          <div className="grid auto-rows-min grid-cols-[repeat(auto-fill,minmax(236px,1fr))] gap-3">
            {rows.map((d) => (
              <PipelineCard key={d.id} definition={d} run={latestRun[d.id]} drifted={drifted.has(d.id)} onOpen={() => onOpen(d.id)} onChanged={() => setReloadKey((k) => k + 1)} />
            ))}
          </div>
        ) : (
          <div className="overflow-hidden rounded-[11px] border border-border bg-card/55">
            {rows.map((d) => (
              <PipelineRow key={d.id} definition={d} run={latestRun[d.id]} drifted={drifted.has(d.id)} onOpen={() => onOpen(d.id)} onChanged={() => setReloadKey((k) => k + 1)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function statusLabel(run: PipelineRun | undefined): string {
  return run ? run.status.replace(/_/g, " ") : "never run";
}

const PUBLISH_LABEL: Record<PipelineDefinitionStatus, string> = {
  draft: "Draft",
  published: "Published",
  "unpublished-changes": "Unpublished changes",
};

/** "Runs every hour" — only shown for a pipeline with an automatic trigger. */
function ScheduleNote({ definition, inline }: { definition: PipelineDefinition; inline?: boolean }) {
  const text = describeTrigger(definition.trigger);
  if (!text) return inline ? <span className="w-44 shrink-0" /> : null;
  return (
    <span className={inline ? "w-44 shrink-0 truncate text-primary/90" : "text-[11px] text-primary/90"} title="Runs only while DLWAY is open in this browser tab">
      Runs {text}
    </span>
  );
}

const DRIFT_NOTE = "A model or workflow this pipeline uses has changed since it was published. Publish & Run picks up the new version.";

function PipelineCard({ definition, run, drifted, onOpen, onChanged }: { definition: PipelineDefinition; run: PipelineRun | undefined; drifted: boolean; onOpen: () => void; onChanged: () => void }) {
  return (
    <div className="relative">
      <div className="absolute right-2 top-2 z-10">
        <PipelineActions definition={definition} onChanged={onChanged} />
      </div>
      <PipelineCardBody definition={definition} run={run} drifted={drifted} onOpen={onOpen} />
    </div>
  );
}

function PipelineCardBody({ definition, run, drifted, onOpen }: { definition: PipelineDefinition; run: PipelineRun | undefined; drifted: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex w-full flex-col gap-2 rounded-[11px] border border-border bg-card/55 p-3.5 text-left transition-colors hover:border-primary/45">
      <span className="truncate text-[13.5px] font-semibold" title={definition.name}>
        {definition.name}
      </span>
      <span className="flex items-center gap-1.5 text-[11px] capitalize text-muted-foreground">
        <Dot tone={run ? STATUS_TONE[run.status] : "neutral"} glow={run?.status === "running"} />
        {statusLabel(run)}
      </span>
      <span className="text-[11px] text-muted-foreground/80">
        {PUBLISH_LABEL[definitionStatus(definition)]} · Updated {formatRelativeTime(definition.updatedAt)}
      </span>
      <ScheduleNote definition={definition} />
      {drifted && (
        <span className="flex items-center gap-1 text-[11px] text-hub-warn" title={DRIFT_NOTE}>
          <AlertTriangle className="h-3 w-3" /> Its model or workflow changed since publishing
        </span>
      )}
    </button>
  );
}

function PipelineRow({ definition, run, drifted, onOpen, onChanged }: { definition: PipelineDefinition; run: PipelineRun | undefined; drifted: boolean; onOpen: () => void; onChanged: () => void }) {
  return (
    <div className="flex items-center border-b border-border/55 last:border-b-0 hover:bg-foreground/[0.03]">
      <PipelineRowBody definition={definition} run={run} drifted={drifted} onOpen={onOpen} />
      <div className="shrink-0 px-2">
        <PipelineActions definition={definition} onChanged={onChanged} />
      </div>
    </div>
  );
}

function PipelineRowBody({ definition, run, drifted, onOpen }: { definition: PipelineDefinition; run: PipelineRun | undefined; drifted: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left text-[12.5px]">
      <span className="min-w-0 flex-1 truncate font-semibold" title={definition.name}>
        {definition.name}
      </span>
      <span className="flex w-36 shrink-0 items-center gap-1 text-muted-foreground/80">
        {PUBLISH_LABEL[definitionStatus(definition)]}
        {drifted && <AlertTriangle className="h-3 w-3 shrink-0 text-hub-warn" aria-label="Its model or workflow changed since publishing" />}
      </span>
      <ScheduleNote definition={definition} inline />
      <span className="flex w-28 shrink-0 items-center gap-1.5 capitalize text-muted-foreground">
        <Dot tone={run ? STATUS_TONE[run.status] : "neutral"} glow={run?.status === "running"} />
        {statusLabel(run)}
      </span>
      <span className="w-24 shrink-0 text-right text-muted-foreground/80">{formatRelativeTime(definition.updatedAt)}</span>
    </button>
  );
}
