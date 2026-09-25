// Runs one script in its own TF.js worker for a pipeline step: spawned for the step, terminated when
// it ends, and terminated the moment the step is cancelled (a script running in the worker has no
// cooperative cancellation, so killing the worker is the only way to stop training). A dedicated
// worker also keeps a step's model out of any Code-editor or Fine-Tune worker's memory.
//
// Deliberately imports no TF.js: the worker loads it from a CDN, and this file is reachable from
// the Studio's boot path (adapters are registered at start-up).

import { TfjsClient, type CapturedModelArtifact, type TfjsWorkerLike } from "@/lib/runtime/tfjsClient";

export class TfjsRunCancelled extends Error {
  constructor() {
    super("Cancelled.");
    this.name = "TfjsRunCancelled";
  }
}

export interface TfjsStepRun {
  code: string;
  /** Exposed to the script as `dlway.payload`. */
  payload?: unknown;
  captureModelArtifacts?: boolean;
  signal?: AbortSignal;
  /** Test seam: supply an in-memory worker instead of /tfjs-worker.js. */
  workerFactory?: () => TfjsWorkerLike;
  onMetrics?: (metrics: unknown) => void;
  onOutput?: (text: string, level?: string) => void;
  onModelArtifact?: (captured: CapturedModelArtifact) => void;
}

/** Resolves when the script finishes; rejects with the script's own error, or TfjsRunCancelled. */
export async function runInTfjsWorker(run: TfjsStepRun): Promise<void> {
  if (run.signal?.aborted) throw new TfjsRunCancelled();
  const client = new TfjsClient(run.workerFactory ? { workerFactory: run.workerFactory } : undefined);
  client.spawn();
  const onAbort = () => client.terminate();
  run.signal?.addEventListener("abort", onAbort);
  try {
    await client.waitUntilReady();
    await client.run(
      { code: run.code, filename: "pipeline-step.js", payload: run.payload, captureModelArtifacts: run.captureModelArtifacts },
      { onMetrics: run.onMetrics, onOutput: run.onOutput, onModelArtifact: run.onModelArtifact },
    );
  } catch (err) {
    if (run.signal?.aborted) throw new TfjsRunCancelled();
    throw err;
  } finally {
    run.signal?.removeEventListener("abort", onAbort);
    client.terminate();
  }
}
