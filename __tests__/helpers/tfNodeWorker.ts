// A stand-in for public/tfjs-worker.js that runs a step's script in this process, with the real TensorFlow.js (CPU backend) and a model the test built.
// It speaks the same messages as the worker (ready, metrics, output, run-error, done), and gives the script the same `tf` and `dlway.payload` /
// `dlway.loadModelArtifact` / `dlway.reportMetrics`, so a script that works here works there. The artifact the script is handed is ignored: the model comes
// from `build`, which is called once per run (the script disposes it when it is done).

import * as tf from "@tensorflow/tfjs";
import type { TfjsWorkerLike } from "../../lib/runtime/tfjsClient";

export { tf };

export function tfNodeWorkerFactory(build: () => tf.LayersModel | Promise<tf.LayersModel>): () => TfjsWorkerLike {
  return () => {
    const worker = {
      onmessage: null as ((e: { data: Record<string, unknown> }) => void) | null,
      onerror: null,
      postMessage(message: unknown) {
        const { id, code, payload } = message as { id: unknown; code: string; payload: unknown };
        const send = (reply: Record<string, unknown>) => worker.onmessage?.({ data: { id, ...reply } });
        const dlway = {
          payload,
          loadModelArtifact: async () => build(),
          reportMetrics: (metrics: unknown) => send({ type: "metrics", metrics: JSON.parse(JSON.stringify(metrics)) }),
        };
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<void>;
        new AsyncFunction("console", "tf", "dlway", code)(console, tf, dlway).then(
          () => send({ type: "done" }),
          (error: unknown) => {
            send({ type: "output", text: String(error), level: "error" });
            send({ type: "run-error", text: String(error) });
            send({ type: "done" });
          },
        );
      },
      terminate() {},
    };
    queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
    return worker as unknown as TfjsWorkerLike;
  };
}

/** A dense network with the given layers, weights set directly: `layers[i]` is `{ kernel: [in][out], bias: [out], activation }`. */
export function denseNetwork(inputs: number, layers: { kernel: number[][]; bias: number[]; activation: "linear" | "relu" | "sigmoid" | "softmax" | "tanh" }[]): tf.LayersModel {
  const model = tf.sequential();
  layers.forEach((layer, i) => {
    model.add(tf.layers.dense({ units: layer.bias.length, activation: layer.activation, ...(i === 0 ? { inputShape: [inputs] } : {}) }));
  });
  model.setWeights(layers.flatMap((layer) => [tf.tensor2d(layer.kernel), tf.tensor1d(layer.bias)]));
  return model;
}

/** What `dlway.saveModel` is given as its fourth argument. */
interface SaveMeta {
  inputShape?: number[];
  classNames?: string[];
  featureNames?: string[];
  heads?: unknown[];
  encoder?: unknown;
}

/** A stand-in for public/tfjs-worker.js that runs a script that builds its own model: it has `dlway.payload`, `dlway.reportMetrics`
 *  and a `dlway.saveModel` that serializes the model with the real serializer and hands it back, as the worker does with
 *  `captureModelArtifacts`. Each save is also recorded in `saved`, for a test that wants to see them all. */
export function tfScriptWorkerFactory(saved: { name: string; modality: unknown; meta: SaveMeta }[] = []): () => TfjsWorkerLike {
  return () => {
    const worker = {
      onmessage: null as ((e: { data: Record<string, unknown> }) => void) | null,
      onerror: null,
      postMessage(message: unknown) {
        const { id, code, payload, captureModelArtifacts } = message as { id: unknown; code: string; payload: unknown; captureModelArtifacts?: boolean };
        const send = (reply: Record<string, unknown>) => worker.onmessage?.({ data: { id, ...reply } });
        const dlway = {
          payload,
          reportMetrics: (metrics: unknown) => send({ type: "metrics", metrics: JSON.parse(JSON.stringify(metrics)) }),
          saveModel: async (model: tf.LayersModel, name: string, modality: unknown, meta: SaveMeta = {}) => {
            saved.push({ name, modality, meta });
            const { serializeModelArtifact } = await import("../../lib/ml/modelArtifact");
            const artifact = await serializeModelArtifact(model, { modelName: name, kind: "model", modality: modality as never, inputShape: meta.inputShape, classNames: meta.classNames, featureNames: meta.featureNames, heads: meta.heads as never, encoder: meta.encoder as never });
            if (captureModelArtifacts) send({ type: "model-artifact", name, artifact });
          },
        };
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<void>;
        new AsyncFunction("console", "tf", "dlway", code)(console, tf, dlway).then(
          () => send({ type: "done" }),
          (error: unknown) => {
            send({ type: "output", text: String(error), level: "error" });
            send({ type: "run-error", text: String(error) });
            send({ type: "done" });
          },
        );
      },
      terminate() {},
    };
    queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
    return worker as unknown as TfjsWorkerLike;
  };
}
