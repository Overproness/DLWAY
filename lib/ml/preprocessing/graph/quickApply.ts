import { usePrepFlowStore } from "../prepFlowStore";
import { getTransform } from "../registry";
import { spotAfter } from "./graphUtils";
import type { PrepFlowNode, StepNodeData } from "./types";

/** Reads the params of an existing single-input step node of `transformId` immediately
 *  downstream of `fromNodeId`, if any — lets callers merge into existing params (e.g.
 *  accumulating standardize-values mapping groups) before calling `quickApplyStep`. */
export function findExistingChildStep(fromNodeId: string, transformId: string): StepNodeData | undefined {
  const { graph } = usePrepFlowStore.getState();
  if (!graph) return undefined;
  const node = graph.nodes.find(
    (n) =>
      n.data.kind === "step" &&
      n.data.transformId === transformId &&
      graph.edges.some((e) => e.target === n.id && e.source === fromNodeId) &&
      graph.edges.filter((e) => e.target === n.id).length === 1,
  );
  return node?.data.kind === "step" ? node.data : undefined;
}

/** Used by the grid header's filter/standardize/cast/format quick-actions (PLAN §2 — these must
 *  keep working exactly as before, just against the graph model now): finds-or-creates a single-
 *  input step node of `transformId` immediately downstream of `fromNodeId`, applies `params`,
 *  and executes it right away using `fromNodeId`'s cached result — mirrors how these actions
 *  instantly updated the grid in the old linear-ledger model, without requiring the user to open
 *  a config panel and click Apply for this fast path. Returns the affected node id, or null if
 *  the source node has no resolved result yet. */
export function quickApplyStep(
  fromNodeId: string,
  transformId: string,
  params: Record<string, unknown>,
  label: string,
): string | null {
  const store = usePrepFlowStore.getState();
  const { graph, nodeResults } = store;
  if (!graph) return null;
  const fromResult = nodeResults[fromNodeId];
  if (fromResult?.status !== "ok") return null;

  const transform = getTransform(transformId);
  if (!transform || transform.multiInput) return null;

  let targetNode = graph.nodes.find(
    (n) =>
      n.data.kind === "step" &&
      n.data.transformId === transformId &&
      graph.edges.some((e) => e.target === n.id && e.source === fromNodeId) &&
      graph.edges.filter((e) => e.target === n.id).length === 1,
  );

  if (targetNode) {
    store.updateNodeData(targetNode.id, { params });
  } else {
    const sourceNode = graph.nodes.find((n) => n.id === fromNodeId);
    if (!sourceNode) return null;
    const newNode: PrepFlowNode = {
      id: `step-${crypto.randomUUID()}`,
      type: "step",
      position: spotAfter(graph.nodes, sourceNode.position),
      data: { kind: "step", transformId, params, enabled: true, status: "not_configured", label },
    };
    store.addNode(newNode);
    store.connectEdge({
      id: `edge-${crypto.randomUUID()}`,
      source: fromNodeId,
      target: newNode.id,
      sourceHandle: "output",
      targetHandle: "input",
    });
    targetNode = newNode;
  }

  const nodeId = targetNode.id;
  try {
    const { result } = transform.fitTransform(fromResult.df, params as never);
    if (result.assertionPassed === false) {
      throw new Error(result.diagnostics.join("; ") || "Assertion failed");
    }
    store.setNodeResult(nodeId, { status: "ok", df: result.df, log: result.diagnostics });
    store.updateNodeData(nodeId, { status: "executed", params, errorMessage: undefined });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    store.setNodeResult(nodeId, { status: "error", error: message });
    store.updateNodeData(nodeId, { status: "error", errorMessage: message, params });
  }
  store.setSelectedNode(nodeId);
  return nodeId;
}

/** Removes the quick-applied step created for `transformId` immediately downstream of
 *  `fromNodeId`, if one exists — used by "Clear format"-style actions. */
export function quickRemoveStep(fromNodeId: string, transformId: string): void {
  const store = usePrepFlowStore.getState();
  const { graph } = store;
  if (!graph) return;
  const targetNode = graph.nodes.find(
    (n) =>
      n.data.kind === "step" &&
      n.data.transformId === transformId &&
      graph.edges.some((e) => e.target === n.id && e.source === fromNodeId) &&
      graph.edges.filter((e) => e.target === n.id).length === 1,
  );
  if (targetNode) store.removeNode(targetNode.id);
}
