// What the Fine-Tune screen shows of one run, whether it is the run in progress or one the project
// recorded earlier: the same fields, read from live state in the first case and from the run's asset
// in the second (lib/fineTune/records.ts writes both from one shape).

import type { ProjectAsset } from "@/lib/project-store";
import type { EpochPoint, EvalNumbers, FineTuneResult } from "@/lib/fineTune/run";

export type RunStatus = "running" | "done" | "stopped" | "failed";

export interface RunView {
  /** "current" for the run in this session, or the run asset's id. */
  key: string;
  title: string;
  status: RunStatus;
  method: "continue" | "export-script";
  baseModelName: string;
  epochs: EpochPoint[];
  base: EvalNumbers | null;
  result: FineTuneResult | null;
  classNames: string[];
  rows: { train: number; val: number; split?: string; droppedMissingTarget?: number; droppedUnseenLabel?: number; leftOut?: number } | null;
  hyperparams: { epochs?: number; batchSize?: number; learningRate?: number; trainableLayers?: number; [key: string]: unknown } | null;
  earlyStopPatience: number | null;
  error: string | null;
  /** The asset of the model this run made, when it made one. */
  tunedModelAssetId: string | null;
  runAssetId: string | null;
  /** When the run was recorded, in milliseconds. */
  at: number;
}

interface Evaluation {
  base?: EvalNumbers | null;
  tuned?: EvalNumbers | null;
  baseConfusion?: number[][] | null;
  tunedConfusion?: number[][] | null;
  classNames?: string[];
}

const asNumber = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

export function isFineTuneRunAsset(asset: ProjectAsset): boolean {
  return asset.type === "trainingRun" && asset.metadata?.kind === "fineTune" && asset.status !== "archived";
}

/** A run asset as the screen shows it. `lookup` finds an asset by id, to tell which output of the run is a model. */
export function viewFromAsset(asset: ProjectAsset, lookup?: (id: string) => ProjectAsset | null): RunView {
  const m = asset.metadata ?? {};
  const evaluation = (m.evaluation ?? null) as Evaluation | null;
  const history = Array.isArray(m.history) ? (m.history as EpochPoint[]) : [];
  const rows = (m.rows ?? null) as RunView["rows"];
  return {
    key: asset.id,
    title: asset.name.replace(/\s*[\u2014,:-]\s*fine-tuning$/, "").replace(/^Fine-tune: /, ""),
    status: asset.status === "failed" ? "failed" : m.stoppedByUser ? "stopped" : "done",
    method: m.method === "export-script" ? "export-script" : "continue",
    baseModelName: typeof m.baseModelName === "string" ? m.baseModelName : typeof m.baseModel === "string" ? m.baseModel : "",
    epochs: history,
    base: evaluation?.base ?? null,
    result: evaluation
      ? { bestEpoch: asNumber(m.bestEpoch) ?? 0, base: evaluation.base ?? null, tuned: evaluation.tuned ?? null, baseConfusion: evaluation.baseConfusion ?? null, tunedConfusion: evaluation.tunedConfusion ?? null }
      : null,
    classNames: evaluation?.classNames ?? [],
    rows,
    hyperparams: (m.hyperparams ?? null) as RunView["hyperparams"],
    earlyStopPatience: asNumber((m.earlyStopping as { patience?: unknown } | undefined)?.patience),
    error: typeof m.error === "string" ? m.error : null,
    tunedModelAssetId: typeof m.tunedModelAssetId === "string" ? m.tunedModelAssetId : (asset.outputs.find((id) => lookup?.(id)?.type === "modelArtifact") ?? null),
    runAssetId: asset.id,
    at: asset.updatedAt,
  };
}

/** The headline of a run for the list: validation accuracy (or loss) of the tuned model, else the last epoch's. */
export function headline(view: RunView): string {
  if (view.status === "failed") return "failed";
  if (view.method === "export-script") return "script exported";
  const tuned = view.result?.tuned;
  const last = view.epochs[view.epochs.length - 1];
  if (tuned?.accuracy !== undefined) return `${(tuned.accuracy * 100).toFixed(1)}% on validation`;
  if (tuned) return `val loss ${Number(tuned.loss.toPrecision(3))}`;
  if (last?.valAccuracy !== undefined) return `${(last.valAccuracy * 100).toFixed(1)}% val accuracy`;
  if (last?.loss !== undefined) return `loss ${Number(last.loss.toPrecision(3))}`;
  return view.status === "stopped" ? "stopped" : "";
}
