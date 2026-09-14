import type { Edge } from "@xyflow/react";
import type { DataFrame } from "../types";
import { deserializeDataFrame } from "../types";
import { requireTransform } from "../registry";
import { topologicalSort, inputNodeIdsInOrder } from "./graphUtils";
import type { PrepFlowNode, NodeResult, PrepFlowNodeStatus } from "./types";
import type { TransformStepResultData } from "../workerProtocol";

export interface GraphRunCallbacks {
  onNodeResult: (nodeId: string, result: NodeResult) => void;
  onNodeStatus: (nodeId: string, status: PrepFlowNodeStatus, errorMessage?: string) => void;
}

/** The one worker function this runner actually needs — deliberately the narrowest possible
 *  shape (not the full usePreprocessingWorker() return value), so a caller can pass the hook's
 *  own runTransformStep straight through without runGraph depending on React or the hook's other
 *  concerns (schema inference, cancellation, …). `ready` gates whether the worker has finished
 *  booting; omitting this parameter entirely (the pre-existing call shape) keeps every
 *  workerRequired transform on the main thread exactly as before — this is purely additive. */
export interface GraphWorkerDispatch {
  ready: boolean;
  runTransformStep: (transformId: string, df: DataFrame, params: Record<string, unknown>) => Promise<TransformStepResultData>;
}

function okResult(result: NodeResult): result is Extract<NodeResult, { status: "ok" }> {
  return result.status === "ok";
}

/**
 * Executes every enabled Step node in topological order. Source nodes are resolved separately
 * by useAttachedDatasetsBridge (their results are read from `nodeResults`, not recomputed here).
 * Output nodes don't execute — they're just materialize markers. A node whose required inputs
 * aren't all resolved, or whose params fail validation, is left as-is (skipped, not errored) —
 * that's simply "not configured yet", not a run failure.
 *
 * Always recomputes every reachable step node from its live inputs (no dirty-tracking / partial
 * caching) — mirrors the old linear PipelineRunner's "Run re-executes everything" behavior,
 * trading a bit of redundant work for never showing a stale result.
 *
 * Runs every ordinary transform on the main thread — the graph model's arbitrary DAG shape
 * (multiple source nodes, multiInput join/union) doesn't map onto a whole-pipeline worker
 * protocol without real per-node dispatch, and getting a DataFrame (de)serialization boundary
 * wrong would risk silently corrupting the user's data, worse than a slow Run. This at least
 * keeps the tab responsive on a large dataset by yielding to the browser between each node
 * instead of blocking for the whole Run in one synchronous stretch: `onNodeStatus`/`onNodeResult`
 * already fire per-node, so the UI now actually gets to paint that incremental progress rather
 * than only updating once everything is done.
 *
 * `workerDispatch` (optional, additive) closes the one real, narrow gap in that story: a node
 * whose transform declares `workerRequired: true` — genuinely heavy, synchronous, main-thread-
 * blocking compute (SMOTE, sentence embeddings, TF-IDF, fuzzy clustering, …) — is dispatched to a
 * real Web Worker via `workerDispatch.runTransformStep`, one transform at a time, when a worker is
 * supplied and ready. This is deliberately NOT the general "run the whole DAG off-thread"
 * problem named above: a single-input transform's own fitTransform/fitAsync call is exactly as
 * self-contained off-thread as it already is on it (same params, same one input DataFrame, same
 * output shape) — there's no cross-node serialization boundary to get wrong, since every other
 * node in the graph is completely unaffected and keeps running exactly as before. multiInput
 * transforms (join/union) are never dispatched this way — none of the workerRequired transforms
 * are multiInput today, and this function doesn't attempt to support that combination.
 */
export async function runGraph(
  nodes: PrepFlowNode[],
  edges: Edge[],
  nodeResults: Record<string, NodeResult>,
  callbacks: GraphRunCallbacks,
  targetColumns?: string[],
  workerDispatch?: GraphWorkerDispatch,
): Promise<void> {
  const results: Record<string, NodeResult> = { ...nodeResults };
  const order = topologicalSort(nodes, edges);

  for (const node of order) {
    if (node.data.kind !== "step") continue;
    if (!node.data.enabled) continue;

    const inputIds = inputNodeIdsInOrder(edges, node.id);
    const inputResults = inputIds.map((id) => results[id]);
    if (inputIds.length === 0 || inputResults.some((r) => !r || !okResult(r))) {
      continue; // required input(s) missing or unresolved — not configured yet, not an error
    }
    const inputs = inputResults.map((r) => (r as Extract<NodeResult, { status: "ok" }>).df);

    const transform = requireTransform(node.data.transformId);
    if (transform.validateParams?.(node.data.params as never)) continue; // params incomplete

    // Target-aware transforms (stratified split, SMOTE, target/WoE encoding, data valuation) read
    // an internal `_targetColumn` param override rather than declaring their own target-column
    // field — see splitDataset.ts's/targetEncode.ts's own comments. Harmless to merge into every
    // step's params; only the transforms that actually read `_targetColumn` do anything with it.
    const params = { ...node.data.params, _targetColumn: targetColumns?.[0] };

    // Yield to the browser before each node's (synchronous, main-thread) transform runs — see
    // the module comment above. setTimeout rather than requestAnimationFrame so this keeps
    // making progress even if the user switches away from the PrepFlow tab mid-run.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    try {
      let df: DataFrame;
      let log: string[];

      if (transform.multiInput) {
        if (inputs.length < 2) continue; // join/union need both ports wired
        const state = transform.fitMulti!(inputs, params as never);
        const result = transform.transformMulti!(inputs, params as never, state);
        if (result.assertionPassed === false) throw new Error(result.diagnostics.join("; ") || "Assertion failed");
        df = result.df; log = result.diagnostics;
      } else if (transform.workerRequired && workerDispatch?.ready) {
        const [input] = inputs;
        const stepResult = await workerDispatch.runTransformStep(node.data.transformId, input, params);
        if (stepResult.assertionPassed === false) throw new Error(stepResult.diagnostics.join("; ") || "Assertion failed");
        df = deserializeDataFrame(stepResult.dataFrame); log = stepResult.diagnostics;
      } else {
        const [input] = inputs;
        const { result } = transform.fitAsync
          ? await transform.fitAsync(input, params as never)
          : transform.fitTransform(input, params as never);
        if (result.assertionPassed === false) throw new Error(result.diagnostics.join("; ") || "Assertion failed");
        df = result.df; log = result.diagnostics;
      }

      const result: NodeResult = { status: "ok", df, log };
      results[node.id] = result;
      callbacks.onNodeResult(node.id, result);
      callbacks.onNodeStatus(node.id, "executed");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const result: NodeResult = { status: "error", error: message };
      results[node.id] = result;
      callbacks.onNodeResult(node.id, result);
      callbacks.onNodeStatus(node.id, "error", message);
    }
  }
}

/** True once every required input port is connected AND resolved — used to gate whether a node
 *  can transition from "not_configured" to "configured" when its config panel is Applied, and
 *  to drive the input-port indicator on the node itself. */
export function hasRequiredInputs(node: PrepFlowNode, edges: Edge[], nodeResults: Record<string, NodeResult>): boolean {
  if (node.data.kind !== "step") return true;
  const transform = requireTransform(node.data.transformId);
  const inputIds = inputNodeIdsInOrder(edges, node.id);
  const minInputs = transform.multiInput ? 2 : 1;
  if (inputIds.length < minInputs) return false;
  return inputIds.every((id) => nodeResults[id]?.status === "ok");
}
