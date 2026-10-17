"use client";

// The dock's Runs tab: every training run this project has kept, and the ones waiting their turn.
//
// A kept run is the record a Train leaves (lib/ml/modelSaving.ts): the model it made, the version of the
// dataset it read, the design it used, and how each epoch went. They are read back from the project, so
// they are here after a reload and after the person has been in another project and returned. Waiting
// runs are the training queue (lib/studio/trainingQueue.ts), shown above them.

import { useMemo, useState } from "react";
import { Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { openDeploymentWith, openFineTuneWith } from "@/lib/ml/modelSaving";
import { browserModelAssetId, isBrowserModelPath } from "@/lib/ml/browserModels";
import { openModelDesignById } from "@/lib/ml/modelDesigns";
import { listTrainingRuns, restoreDesignFromRun, type RunSummary } from "@/lib/ml/runHistory";
import { getAsset } from "@/lib/project-store";
import { cancelQueuedTraining, clearTrainingQueue, dismissQueuedTraining, useTrainingQueue, type QueuedTraining } from "@/lib/studio/trainingQueue";
import { cn } from "@/lib/utils";
import { formatDuration, formatRelativeTime, plural } from "../datahub/ui/format";
import { HubButton, StatBox, Tag } from "../datahub/ui/hub";
import { formatMetric } from "./RunChart";
import { ChartPane, seriesOf } from "./RunCharts";
import { MicroLabel } from "./ui";
import { useActiveDesign } from "./useActiveDesign";

type Scope = "model" | "all";

function figure(run: RunSummary): string {
  const m = run.metrics;
  if (!m) return "—";
  if (m.valAccuracy !== undefined) return `val acc ${formatMetric(m.valAccuracy)}`;
  if (m.accuracy !== undefined) return `acc ${formatMetric(m.accuracy)}`;
  if (m.valLoss !== undefined) return `val loss ${formatMetric(m.valLoss)}`;
  if (m.loss !== undefined) return `loss ${formatMetric(m.loss)}`;
  return "—";
}

const versionLabel = (run: { datasetName: string | null; datasetVersionNumber: number | null }) =>
  run.datasetName ? `${run.datasetName}${run.datasetVersionNumber ? ` · v${run.datasetVersionNumber}` : ""}` : "no dataset recorded";

function QueueRow({ entry, here }: { entry: QueuedTraining; here: boolean }) {
  const tone = entry.status === "failed" ? "danger" : entry.status === "running" || entry.status === "starting" ? "accent" : "neutral";
  const word = entry.status === "queued" ? (here ? "waiting" : "waiting for its project") : entry.status === "starting" ? "starting" : entry.status === "running" ? "training" : entry.status === "cancelled" ? "stopped" : "failed";
  return (
    <li className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
      {entry.status === "starting" || entry.status === "running" ? <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" /> : <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground/50" />}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] text-foreground">{entry.label}</span>
        {entry.reason && <span className={cn("block truncate text-[11px]", entry.status === "failed" ? "text-hub-danger" : "text-muted-foreground")}>{entry.reason}</span>}
      </span>
      <Tag tone={tone}>{word}</Tag>
      {(entry.status === "queued" || entry.status === "starting") && (
        <button type="button" aria-label={`Take ${entry.label} out of the queue`} title="Take it out of the queue" onClick={() => cancelQueuedTraining(entry.id)} className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground">
          <X aria-hidden className="h-3.5 w-3.5" />
        </button>
      )}
      {(entry.status === "failed" || entry.status === "cancelled") && (
        <button type="button" aria-label={`Dismiss ${entry.label}`} title="Dismiss" onClick={() => dismissQueuedTraining(entry.id)} className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground">
          <X aria-hidden className="h-3.5 w-3.5" />
        </button>
      )}
    </li>
  );
}

function RunDetail({ run, projectId, canEdit, height }: { run: RunSummary; projectId: string; canEdit: boolean; height: number }) {
  const m = run.metrics;
  const modelStillThere = !!run.modelPath && (!isBrowserModelPath(run.modelPath) || !!getAsset(browserModelAssetId(run.modelPath), projectId));
  const loss = seriesOf(run.history, "loss", "valLoss");
  const accuracy = seriesOf(run.history, "accuracy", "valAccuracy");
  const hasLoss = loss.some((entry) => entry.points.length > 0);
  const hasAccuracy = accuracy.some((entry) => entry.points.length > 0);
  const chartHeight = Math.max(88, height - 150);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 pb-2 pt-3">
        <span className="min-w-0 text-[13px] font-semibold text-foreground">{run.modelName ?? run.name}</span>
        <span className="font-mono text-[10.5px] text-muted-foreground">{versionLabel(run)}</span>
        {run.source === "pipeline" && <Tag tone="neutral" title="Trained by a pipeline step">pipeline</Tag>}
        <span className="flex-1" />
        {modelStillThere && run.modelPath && (
          <>
            <HubButton size="xs" variant="outline" onClick={() => openFineTuneWith(run.modelPath!)} title="Open Fine-Tune with this model chosen">Fine-tune</HubButton>
            <HubButton size="xs" variant="outline" onClick={() => openDeploymentWith(run.modelPath!)} title="Deploy this model: Deployment opens with a page already built">Deploy</HubButton>
          </>
        )}
        {run.modelGraphId && run.designName && (
          <HubButton size="xs" variant="outline" disabled={!canEdit} onClick={() => openModelDesignById(projectId, run.modelGraphId!)} title={run.designChangedSince ? "Open the model this came from. It has been edited since this run." : "Open the model this came from"}>
            Open model{run.designChangedSince ? " (edited since)" : ""}
          </HubButton>
        )}
        {run.hasDesignSnapshot && (run.designChangedSince || !run.designName) && (
          <HubButton
            size="xs"
            variant="outline"
            disabled={!canEdit}
            title="Start a new model from the layers and settings this run used"
            onClick={() => {
              const restored = restoreDesignFromRun(projectId, run.id);
              if (restored) toast.success(`Restored as “${restored.name}”.`);
              else toast.error("This run did not keep its design.");
            }}
          >
            Restore the design it used
          </HubButton>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-1.5 px-4 pb-2">
        <StatBox label="epochs" value={run.totalEpochs ? `${run.epochsCompleted} / ${run.totalEpochs}` : run.epochsCompleted} className="px-2.5 py-1.5" />
        {m?.loss !== undefined && <StatBox label="loss" value={formatMetric(m.loss)} className="px-2.5 py-1.5" />}
        {m?.valLoss !== undefined && <StatBox label="val loss" value={formatMetric(m.valLoss)} className="px-2.5 py-1.5" />}
        {m?.accuracy !== undefined && <StatBox label="accuracy" value={formatMetric(m.accuracy)} className="px-2.5 py-1.5" />}
        {m?.valAccuracy !== undefined && <StatBox label="val accuracy" value={formatMetric(m.valAccuracy)} className="px-2.5 py-1.5" />}
        {run.durationMs !== null && <StatBox label="took" value={formatDuration(run.durationMs)} className="px-2.5 py-1.5" />}
      </div>
      {hasLoss || hasAccuracy ? (
        <div className="flex min-h-0 flex-1 divide-x divide-border/70 overflow-x-auto">
          {hasLoss && <ChartPane title="Loss" series={loss} height={chartHeight} />}
          {hasAccuracy && <ChartPane title="Accuracy" series={accuracy} height={chartHeight} />}
        </div>
      ) : (
        <p className="px-4 py-3 text-[12px] text-muted-foreground">This run did not report its epochs, so there is no curve to show.</p>
      )}
    </div>
  );
}

interface RunsPaneProps {
  height: number;
  /** Models can be opened or restored; false while a run holds the canvas. */
  canEdit: boolean;
}

export function RunsPane({ height, canEdit }: RunsPaneProps) {
  const { projectId, graphId, stamp } = useActiveDesign();
  const queue = useTrainingQueue();
  const [scope, setScope] = useState<Scope>("model");
  const [chosenId, setChosenId] = useState<string | null>(null);

  // Read again whenever the project changes: a run being kept is a change to it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const all = useMemo(() => listTrainingRuns(projectId), [projectId, stamp]);
  const ofModel = useMemo(() => (graphId ? all.filter((run) => run.modelGraphId === graphId) : []), [all, graphId]);
  // "This model" is only a useful default while it has runs; otherwise show everything rather than an empty list.
  const effectiveScope: Scope = scope === "model" && ofModel.length > 0 ? "model" : "all";
  const shown = effectiveScope === "model" ? ofModel : all;
  const selected = shown.find((run) => run.id === chosenId) ?? shown[0] ?? null;

  const mine = queue.filter((entry) => entry.projectId === projectId);
  const waiting = mine.filter((entry) => entry.status === "queued").length;
  // A run for another project is not this project's to show, but it should not be a surprise either.
  const elsewhere = queue.filter((entry) => entry.projectId !== projectId && (entry.status === "queued" || entry.status === "running" || entry.status === "starting")).length;

  if (!projectId) {
    return <p className="grid h-full place-items-center px-6 text-center text-[12.5px] text-muted-foreground">Open a project to see the runs it has kept.</p>;
  }

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-[320px] flex-1 flex-col border-r border-border/70">
        <div className="flex shrink-0 items-center gap-2 px-4 pb-1.5 pt-3">
          <MicroLabel>Runs</MicroLabel>
          <span className="font-mono text-[10.5px] text-muted-foreground">{plural(shown.length, "kept run")}</span>
          <span className="flex-1" />
          {ofModel.length > 0 && all.length > ofModel.length && (
            <div role="tablist" aria-label="Which runs" className="flex gap-0.5 rounded-md border border-border bg-foreground/[0.03] p-0.5">
              {(["model", "all"] as const).map((option) => (
                <button key={option} type="button" role="tab" aria-selected={effectiveScope === option} onClick={() => setScope(option)} className={cn("rounded px-2 py-[2px] font-mono text-[10.5px]", effectiveScope === option ? "bg-primary font-semibold text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                  {option === "model" ? `This model · ${ofModel.length}` : `All · ${all.length}`}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {(mine.length > 0 || elsewhere > 0) && (
            <section aria-label="Queue" className="mb-2 border-b border-border/60 pb-1.5">
              <div className="flex items-center gap-2 px-2 py-1">
                <MicroLabel>Queue</MicroLabel>
                <span className="font-mono text-[10.5px] text-muted-foreground">{[waiting > 0 ? `${waiting} waiting` : "", elsewhere > 0 ? `${elsewhere} in other projects` : ""].filter(Boolean).join(" · ")}</span>
                <span className="flex-1" />
                {waiting > 0 && (
                  <button type="button" onClick={() => projectId && clearTrainingQueue(projectId)} className="font-mono text-[10.5px] text-muted-foreground hover:text-foreground">
                    clear waiting
                  </button>
                )}
              </div>
              <ul>
                {mine.map((entry) => (
                  <QueueRow key={entry.id} entry={entry} here />
                ))}
              </ul>
            </section>
          )}
          {shown.length === 0 ? (
            <p className="px-3 py-6 text-center text-[12.5px] leading-relaxed text-muted-foreground">
              No runs kept yet. Every Train keeps the model it makes, the version of the dataset it read, the layers and settings it used, and its loss and accuracy by epoch, here.
            </p>
          ) : (
            <ul>
              {shown.map((run) => {
                const on = run.id === selected?.id;
                return (
                  <li key={run.id}>
                    <button type="button" aria-current={on} onClick={() => setChosenId(run.id)} className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-foreground/[0.05]", on && "bg-primary/[0.09]")}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-medium text-foreground">{run.modelName ?? run.name}</span>
                        <span className="mt-0.5 block truncate font-mono text-[10.5px] text-muted-foreground">
                          {versionLabel(run)} · {formatRelativeTime(run.ranAt)}
                          {effectiveScope === "all" && run.designName && run.designName !== run.modelName ? ` · ${run.designName}` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-right font-mono text-[10.5px] text-muted-foreground">
                        <span className="block text-foreground/85">{figure(run)}</span>
                        <span className="block">{run.totalEpochs ? `${run.epochsCompleted}/${run.totalEpochs}` : `${run.epochsCompleted}`} epochs</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
      <div className="min-w-0 flex-[1.4]">
        {selected ? <RunDetail key={selected.id} run={selected} projectId={projectId} canEdit={canEdit} height={height} /> : <p className="grid h-full place-items-center px-6 text-center text-[12.5px] text-muted-foreground">Select a run to see its curves and what it was trained on.</p>}
      </div>
    </div>
  );
}
