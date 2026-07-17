// Webpack worker bundle entry — imported via new Worker(new URL(..., import.meta.url))
// Sets up TF.js CPU backend and registers all transforms before handling messages.
import * as tf from "@tensorflow/tfjs";

// Register all transforms via side effects
import "./transforms/index";

import { PipelineRunner } from "./pipeline";
import { deserializeDataFrame, serializeDataFrame, getTransferables } from "./types";
import { bridgeToDataFrame } from "./dataframeBridge";
import { inferSchema } from "./schemaInference";
import type { WorkerRequest, WorkerResponse } from "./workerProtocol";

function postWorkerMessage(message: WorkerResponse, transfer?: Transferable[]): void {
  (self as unknown as { postMessage(message: WorkerResponse, transfer?: Transferable[]): void })
    .postMessage(message, transfer);
}

// Workers have no WebGL canvas — use CPU backend
tf.setBackend("cpu").catch(() => {});

// Expose tf on globalThis so workerRequired transforms can access it
(globalThis as Record<string, unknown>)["tf"] = tf;

// Also expose @huggingface/transformers if available
import("@huggingface/transformers")
  .then(hf => { (globalThis as Record<string, unknown>)["HF"] = hf; })
  .catch(() => {});

postWorkerMessage({ type: "ready" });

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  const id = msg.id;

  try {
    if (msg.type === "fit-transform") {
      const df = deserializeDataFrame(msg.dataFrame);
      const { pipeline, df: outDf, log } = await PipelineRunner.fitTransform(msg.pipeline, df);
      const outSdf = serializeDataFrame(outDf);
      const response: WorkerResponse = {
        type: "result",
        id,
        data: { pipeline, dataFrame: outSdf, diagnostics: log },
      };
      postWorkerMessage(response, getTransferables(outSdf));
    } else if (msg.type === "transform-only") {
      const df = deserializeDataFrame(msg.dataFrame);
      const { df: outDf, log } = await PipelineRunner.transform(msg.pipeline, df);
      const outSdf = serializeDataFrame(outDf);
      const response: WorkerResponse = {
        type: "result",
        id,
        data: { pipeline: msg.pipeline, dataFrame: outSdf, diagnostics: log },
      };
      postWorkerMessage(response, getTransferables(outSdf));
    } else if (msg.type === "fit-step") {
      const df = deserializeDataFrame(msg.dataFrame);
      const singleStep = { ...msg.pipeline, steps: [msg.step] };
      const { pipeline: fitted } = await PipelineRunner.fitTransform(singleStep, df);
      const fittedState = fitted.fittedStates[msg.step.id];
      const response: WorkerResponse = { type: "fitted-step", id, fittedState };
      postWorkerMessage(response);
    } else if (msg.type === "infer-schema") {
      const schema = inferSchema(
        msg.datasetId,
        msg.datasetName,
        msg.headers,
        msg.rows,
        msg.sourceKind,
      );
      const frame = bridgeToDataFrame(msg.headers, msg.rows, schema);
      const serialized = serializeDataFrame(frame);
      const response: WorkerResponse = {
        type: "schema-inferred",
        id,
        schema,
        frame: serialized,
      };
      postWorkerMessage(response, getTransferables(serialized));
    } else if (msg.type === "cancel") {
      // No long-running ops are cancellable mid-flight in this sync model
      // Future: use AbortController when streaming is added
    }
  } catch (err) {
    const response: WorkerResponse = { type: "error", id, text: String(err) };
    postWorkerMessage(response);
  }
};
