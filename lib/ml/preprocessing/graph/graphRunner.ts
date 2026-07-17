import type { Edge } from "@xyflow/react";
import type { DataFrame } from "../types";
import { requireTransform } from "../registry";
import { topologicalSort, inputNodeIdsInOrder } from "./graphUtils";
import type { PrepFlowNode, NodeResult, PrepFlowNodeStatus } from "./types";

export interface GraphRunCallbacks {
  onNodeResult: (nodeId: string, result: NodeResult) => void;
  onNodeStatus: (nodeId: string, status: PrepFlowNodeStatus, errorMessage?: string) => void;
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
 */
export async function runGraph(
  nodes: PrepFlowNode[],
  edges: Edge[],
  nodeResults: Record<string, NodeResult>,
  callbacks: GraphRunCallbacks,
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

    try {
      let df: DataFrame;
      let log: string[];

      if (transform.multiInput) {
        if (inputs.length < 2) continue; // join/union need both ports wired
        const state = transform.fitMulti!(inputs, node.data.params as never);
        const result = transform.transformMulti!(inputs, node.data.params as never, state);
        if (result.assertionPassed === false) throw new Error(result.diagnostics.join("; ") || "Assertion failed");
        df = result.df; log = result.diagnostics;
      } else {
        const [input] = inputs;
        const { result } = transform.fitAsync
          ? await transform.fitAsync(input, node.data.params as never)
          : transform.fitTransform(input, node.data.params as never);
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
