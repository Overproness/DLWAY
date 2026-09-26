// Runs a trained model over feature rows in a dedicated TF.js worker, in bounded batches, and hands
// back the raw output rows in input order. The Evaluate and Batch-predict steps both go through it.
//
// Each batch is sent back as it finishes (`offset` says where it belongs), so peak memory in the
// worker is one batch, progress can be reported, and a cancelled run never leaves a half-filled
// result: cancelling terminates the worker and this rejects.

import type { ModelArtifactFile } from "@/lib/ml/modelArtifact";
import type { TfjsWorkerLike } from "@/lib/runtime/tfjsClient";
import { runInTfjsWorker } from "./tfjsRun";

export const DEFAULT_PREDICT_BATCH_SIZE = 2000;

const PREDICT_SCRIPT = `
const artifact = dlway.payload.artifact;
const features = dlway.payload.features;
const batchSize = dlway.payload.batchSize;
const model = await dlway.loadModelArtifact(artifact);
for (let i = 0; i < features.length; i += batchSize) {
  const xs = tf.tensor2d(features.slice(i, i + batchSize));
  const output = model.predict(xs);
  const rows = await output.array();
  xs.dispose();
  output.dispose();
  dlway.reportMetrics({ kind: "predictions", offset: i, predictions: rows });
}
model.dispose();
`;

export interface PredictRowsInput {
  artifact: ModelArtifactFile;
  /** One numeric feature vector per row, in the artifact's `featureNames` order. */
  features: number[][];
  batchSize?: number;
  signal?: AbortSignal;
  workerFactory?: () => TfjsWorkerLike;
  /** Called as batches arrive with how many rows are predicted so far. */
  onProgress?: (done: number, total: number) => void;
  onOutput?: (text: string, level?: string) => void;
  /** Said while waiting for another TF.js run to finish. */
  onWaiting?: (message: string) => void;
  /** Names this step for whoever it makes wait. */
  label?: string;
}

/** Resolves to one output row per input row. Rejects with the script's error, or TfjsRunCancelled. */
export async function predictRows(input: PredictRowsInput): Promise<number[][]> {
  const { features } = input;
  const result: (number[] | undefined)[] = new Array(features.length);
  let done = 0;
  await runInTfjsWorker({
    code: PREDICT_SCRIPT,
    payload: { artifact: input.artifact, features, batchSize: input.batchSize ?? DEFAULT_PREDICT_BATCH_SIZE },
    signal: input.signal,
    workerFactory: input.workerFactory,
    onOutput: input.onOutput,
    onWaiting: input.onWaiting,
    label: input.label,
    onMetrics: (payload) => {
      const p = payload as { kind?: string; offset?: number; predictions?: number[][] };
      if (p?.kind !== "predictions" || !Array.isArray(p.predictions)) return;
      const offset = typeof p.offset === "number" ? p.offset : 0;
      p.predictions.forEach((row, i) => {
        if (offset + i < result.length && result[offset + i] === undefined) {
          result[offset + i] = row;
          done++;
        }
      });
      input.onProgress?.(done, features.length);
    },
  });
  if (done !== features.length) throw new Error(`The model returned ${done} prediction(s) for ${features.length} row(s).`);
  return result as number[][];
}
