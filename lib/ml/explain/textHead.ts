// Explaining a head on a text encoder that the project kept: find the model, read each text through its encoder, ask the head, and hand the answers to
// ./words.ts. Nothing is saved: the explanation is of one text the person typed, and it is quick to make again.

import { getAsset, type ProjectAsset } from "@/lib/project-store";
import { browserModelPath, isBrowserModelAsset, readBrowserModelArtifact } from "../browserModels";
import { encodeRowsForHead } from "../encodedRows";
import type { EncoderProgress, RuntimeFactory } from "../encoders";
import type { ModelArtifactFile, ModelEncoderRef } from "../modelArtifact";
import { resolveModelHead } from "../modelHeads";
import { predictRows } from "@/lib/pipelines/ml/predictRows";
import type { TfjsWorkerLike } from "@/lib/runtime/tfjsClient";
import { explainWords, type WordExplanation } from "./words";

/** The encoder a project model reads text through, or null for any other model (a table model, a picture head, a classical model). */
export function textEncoderOf(asset: Pick<ProjectAsset, "metadata">): ModelEncoderRef | null {
  const encoder = asset.metadata?.encoder as Partial<ModelEncoderRef> | undefined;
  return encoder && typeof encoder === "object" && encoder.kind === "text" && typeof encoder.modelId === "string" ? (encoder as ModelEncoderRef) : null;
}

export interface TextHeadInfo {
  name: string;
  classNames: string[];
  encoder: ModelEncoderRef;
  /** The column of text the head was tuned on, when it recorded one: where a sample text can come from. */
  inputColumn: string | null;
}

/** What the screen needs to offer an explanation of a text head, from the model's record alone (no file is read). */
export function describeTextHead(projectId: string, modelAssetId: string): TextHeadInfo {
  const asset = getAsset(modelAssetId, projectId);
  if (!asset) throw new Error("The model is gone from this project.");
  const encoder = isBrowserModelAsset(asset) ? textEncoderOf(asset) : null;
  if (!encoder) throw new Error("That is not a head on a text encoder.");
  const classNames = Array.isArray(asset.metadata.classNames) ? (asset.metadata.classNames as unknown[]).map(String) : [];
  const inputColumn = typeof asset.metadata.inputColumn === "string" && asset.metadata.inputColumn.trim() ? asset.metadata.inputColumn.trim() : null;
  return { name: asset.name, classNames, encoder, inputColumn };
}

export interface TextExplainJob {
  projectId: string;
  modelAssetId: string;
  text: string;
  /** The class to explain; the one the head gave the text when omitted. */
  positiveClass?: string;
  signal?: AbortSignal;
  /** Said while the encoder loads (the first time it is downloaded) and while the head waits for the TF.js worker. */
  onStatus?: (message: string) => void;
  /** Test seams: a stand-in TF.js worker and a stand-in encoder runtime. */
  workerFactory?: () => TfjsWorkerLike;
  runtimeFactory?: RuntimeFactory;
}

async function loadHead(job: Pick<TextExplainJob, "projectId" | "modelAssetId">): Promise<{ artifact: ModelArtifactFile; encoder: ModelEncoderRef; classNames: string[]; headIndex: number; modelName: string }> {
  const asset = getAsset(job.modelAssetId, job.projectId);
  if (!asset) throw new Error("The model is gone from this project.");
  if (!isBrowserModelAsset(asset)) throw new Error("That model is not a head kept in this browser.");
  const artifact = await readBrowserModelArtifact(job.projectId, browserModelPath(asset.id));
  if (!artifact) throw new Error("The model's stored copy is gone, so it cannot be explained. Tune the head again.");
  const encoder = artifact.encoder;
  if (!encoder || encoder.kind !== "text") throw new Error("That is not a head on a text encoder.");
  const resolved = resolveModelHead({ artifact, metadata: asset.metadata ?? {}, modelName: asset.name, allowEncoder: true });
  if (!resolved.ok) throw new Error(resolved.message);
  if (resolved.head.taskType === "regression") throw new Error("A head that predicts a number is not explained word by word yet: the effects are changes in the chance of a class.");
  return { artifact, encoder, classNames: resolved.head.classNames, headIndex: resolved.head.index, modelName: asset.name };
}

/** Which words of a text moved a head's answer, by leaving each out in turn. */
export async function explainTextOfModel(job: TextExplainJob): Promise<WordExplanation> {
  const { artifact, encoder, classNames, headIndex } = await loadHead(job);
  const say = (message: string) => job.onStatus?.(message);
  return explainWords({
    text: job.text,
    classNames,
    positiveClass: job.positiveClass,
    signal: job.signal,
    score: async (texts) => {
      const encoded = await encodeRowsForHead({
        encoder,
        values: texts,
        signal: job.signal,
        runtimeFactory: job.runtimeFactory,
        onLoading: (info: EncoderProgress) => say(info.status === "progress" && typeof info.progress === "number" ? `Downloading the encoder… ${Math.round(info.progress)}%` : `Loading ${encoder.modelId}…`),
        onProgress: (p) => say(`Read ${p.done} of ${p.total} text(s) through the encoder`),
      });
      const features = encoded.vectors.filter((v): v is number[] => v !== null);
      say("Asking the head…");
      return predictRows({ artifact, headIndex, features, signal: job.signal, workerFactory: job.workerFactory, label: "Explain", onWaiting: say });
    },
  });
}
