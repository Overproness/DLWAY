import { create } from "zustand";
import type { Edge } from "@xyflow/react";
import type { DatasetSchema } from "./columnSchema";
import type { DataSource } from "@/lib/dataHub/types";
import type { PreprocessingGraph, PrepFlowNode, PrepFlowNodeData, NodeResult } from "./graph/types";
import { getDescendantIds } from "./graph/graphUtils";

interface RunProgress {
  stepIndex: number;
  totalSteps: number;
  stepName: string;
}

interface PrepFlowState {
  runStatus: "idle" | "running" | "done" | "error";
  runProgress: RunProgress | null;
  runLog: string[];
  inputSchema: DatasetSchema | null;
  /** Second input's live schema — only populated while a multi-input node (join/union) is open
   *  in NodeConfigPanel, so KeyPairsField's "right column" dropdown can be schema-aware too. */
  inputSchemaRight: DatasetSchema | null;
  /** All Data Hub sources attachable to this workflow as Source nodes. */
  availableDatasets: DataSource[];

  setRunStatus: (s: PrepFlowState["runStatus"]) => void;
  setRunProgress: (p: RunProgress | null) => void;
  appendLog: (msg: string) => void;
  clearLog: () => void;
  setInputSchema: (schema: DatasetSchema | null) => void;
  setInputSchemaRight: (schema: DatasetSchema | null) => void;
  setAvailableDatasets: (sources: DataSource[]) => void;

  // ── Node-graph canvas (the sole authoring model — see lib/ml/preprocessing/graph/) ────────
  /** Datasets attached to this workflow — each gets an always-present Source node. */
  attachedDatasetIds: string[];
  graph: PreprocessingGraph | null;
  /** Per-node cached execution result — powers per-node live preview and schema resolution. */
  nodeResults: Record<string, NodeResult>;
  selectedNodeId: string | null;
  graphPast: PreprocessingGraph[];
  graphFuture: PreprocessingGraph[];

  ensureGraph: () => void;
  attachDataset: (datasetId: string, datasetName: string, position?: { x: number; y: number }) => void;
  reconcileSourceNodes: () => void;
  detachDataset: (datasetId: string) => void;
  addNode: (node: PrepFlowNode) => void;
  removeNode: (nodeId: string) => void;
  updateNodeData: (nodeId: string, patch: Partial<PrepFlowNodeData>) => void;
  setTargetColumns: (columns: string[]) => void;
  setNodePosition: (nodeId: string, position: { x: number; y: number }) => void;
  setNodes: (nodes: PrepFlowNode[]) => void;
  setEdges: (edges: Edge[]) => void;
  connectEdge: (edge: Edge) => void;
  removeEdge: (edgeId: string) => void;
  setNodeResult: (nodeId: string, result: NodeResult) => void;
  setSelectedNode: (nodeId: string | null) => void;
  undoGraph: () => void;
  redoGraph: () => void;
}

const GRAPH_HISTORY_LIMIT = 30;

function emptyGraph(): PreprocessingGraph {
  const now = Date.now();
  return { id: crypto.randomUUID(), name: "Untitled Workflow", nodes: [], edges: [], version: 1, createdAt: now, updatedAt: now };
}

/** Simple cascading auto-placement for newly added nodes — the user can freely drag afterward. */
function nextNodePosition(existing: PrepFlowNode[]): { x: number; y: number } {
  const count = existing.length;
  return { x: 80 + (count % 5) * 220, y: 80 + Math.floor(count / 5) * 140 };
}

export const usePrepFlowStore = create<PrepFlowState>()((set, get) => ({
  runStatus: "idle",
  runProgress: null,
  runLog: [],
  inputSchema: null,
  inputSchemaRight: null,
  availableDatasets: [],

  attachedDatasetIds: [],
  graph: null,
  nodeResults: {},
  selectedNodeId: null,
  graphPast: [],
  graphFuture: [],

  setRunStatus: (runStatus) => set({ runStatus }),
  setRunProgress: (runProgress) => set({ runProgress }),
  appendLog: (msg) => set(s => ({ runLog: [...s.runLog, msg] })),
  clearLog: () => set({ runLog: [] }),
  setInputSchema: (inputSchema) => set({ inputSchema }),
  setInputSchemaRight: (inputSchemaRight) => set({ inputSchemaRight }),
  setAvailableDatasets: (availableDatasets) => set({ availableDatasets }),

  // ── Node-graph canvas actions ─────────────────────────────────────────────────────────────
  ensureGraph: () => {
    if (!get().graph) set({ graph: emptyGraph() });
  },

  attachDataset: (datasetId, datasetName, position) => {
    get().ensureGraph();
    const graph = get().graph!;
    if (get().attachedDatasetIds.includes(datasetId)) return;
    const node: PrepFlowNode = {
      id: `source-${datasetId}`,
      type: "source",
      position: position ?? nextNodePosition(graph.nodes),
      data: { kind: "source", datasetId, datasetName },
    };
    set({
      attachedDatasetIds: [...get().attachedDatasetIds, datasetId],
      graph: { ...graph, nodes: [...graph.nodes, node], updatedAt: Date.now() },
    });
  },

  // Removes any Source node whose dataset is no longer attached, and collapses duplicate Source
  // nodes for the same dataset down to one — attachDataset's node id (`source-<datasetId>`) is
  // deterministic and guarded against re-adding, so this shouldn't happen via normal use, but
  // dev-time HMR module reloads (a fresh store instance picking up graph state that outlived the
  // datasets it referenced) or a stale-closure double-attach race can otherwise leave orphaned or
  // duplicated Source nodes sitting on the canvas. Safe to call anytime; a no-op when clean.
  //
  // Also cross-checks against `availableDatasets` (the live Data Hub registry, pushed down every
  // render by PrepFlowPanel) rather than trusting `attachedDatasetIds` alone: DataHub's own
  // delete path (DataHub.tsx's removeFile) has no knowledge of PrepFlow and never calls
  // detachDataset, so a dataset deleted there would otherwise leave its Source node — and its
  // attachedDatasetIds entry — stranded on the canvas forever, showing a dataset that no longer
  // exists.
  reconcileSourceNodes: () => {
    const graph = get().graph;
    if (!graph) return;
    const liveIds = new Set(get().availableDatasets.map((d) => d.id));
    const attachedDatasetIds = get().attachedDatasetIds;
    const attachedSet = new Set(attachedDatasetIds.filter((id) => liveIds.has(id)));
    const seenNodeIds = new Set<string>();
    const seenDatasetIds = new Set<string>();
    const nodes = graph.nodes.filter((n) => {
      if (seenNodeIds.has(n.id)) return false;
      seenNodeIds.add(n.id);
      if (n.data.kind === "source") {
        if (!attachedSet.has(n.data.datasetId)) return false;
        if (seenDatasetIds.has(n.data.datasetId)) return false;
        seenDatasetIds.add(n.data.datasetId);
      }
      return true;
    });
    const attachedChanged = attachedSet.size !== attachedDatasetIds.length;
    if (nodes.length === graph.nodes.length && !attachedChanged) return;
    const keptIds = new Set(nodes.map((n) => n.id));
    const edges = graph.edges.filter((e) => keptIds.has(e.source) && keptIds.has(e.target));
    const nodeResults = { ...get().nodeResults };
    graph.nodes.forEach((n) => { if (!keptIds.has(n.id)) delete nodeResults[n.id]; });
    set({
      graph: { ...graph, nodes, edges, updatedAt: Date.now() },
      nodeResults,
      ...(attachedChanged ? { attachedDatasetIds: [...attachedSet] } : {}),
    });
  },

  detachDataset: (datasetId) => {
    const graph = get().graph;
    if (!graph) return;
    const nodeId = `source-${datasetId}`;
    const descendantIds = getDescendantIds(graph.edges, nodeId);
    const nodes = graph.nodes
      .filter((n) => n.id !== nodeId)
      .map((n) => (descendantIds.includes(n.id) && n.data.kind === "step" ? { ...n, data: { ...n.data, status: "not_configured" as const } } : n));
    const edges = graph.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
    set({
      attachedDatasetIds: get().attachedDatasetIds.filter((id) => id !== datasetId),
      graph: { ...graph, nodes, edges, updatedAt: Date.now() },
      selectedNodeId: get().selectedNodeId === nodeId ? null : get().selectedNodeId,
    });
  },

  addNode: (node) => {
    get().ensureGraph();
    const graph = get().graph!;
    const graphPast = [...get().graphPast, graph].slice(-GRAPH_HISTORY_LIMIT);
    set({
      graph: { ...graph, nodes: [...graph.nodes, node], updatedAt: Date.now() },
      graphPast, graphFuture: [],
    });
  },

  removeNode: (nodeId) => {
    const graph = get().graph;
    if (!graph) return;
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node || node.data.kind === "source") return; // source nodes: attach/detach only
    const descendantIds = getDescendantIds(graph.edges, nodeId);
    const nodes = graph.nodes
      .filter((n) => n.id !== nodeId)
      .map((n) => (descendantIds.includes(n.id) && n.data.kind === "step" ? { ...n, data: { ...n.data, status: "not_configured" as const } } : n));
    const edges = graph.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
    const nodeResults = { ...get().nodeResults };
    delete nodeResults[nodeId];
    descendantIds.forEach((id) => delete nodeResults[id]);
    const graphPast = [...get().graphPast, graph].slice(-GRAPH_HISTORY_LIMIT);
    set({
      graph: { ...graph, nodes, edges, updatedAt: Date.now() },
      nodeResults,
      selectedNodeId: get().selectedNodeId === nodeId ? null : get().selectedNodeId,
      graphPast, graphFuture: [],
    });
  },

  updateNodeData: (nodeId, patch) => {
    const graph = get().graph;
    if (!graph) return;
    const graphPast = [...get().graphPast, graph].slice(-GRAPH_HISTORY_LIMIT);
    const nodes = graph.nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, ...patch } as PrepFlowNodeData } : n));
    set({ graph: { ...graph, nodes, updatedAt: Date.now() }, graphPast, graphFuture: [] });
  },

  setTargetColumns: (targetColumns) => {
    const graph = get().graph;
    if (!graph) return;
    const graphPast = [...get().graphPast, graph].slice(-GRAPH_HISTORY_LIMIT);
    set({ graph: { ...graph, targetColumns, updatedAt: Date.now() }, graphPast, graphFuture: [] });
  },

  setNodePosition: (nodeId, position) => {
    const graph = get().graph;
    if (!graph) return;
    const nodes = graph.nodes.map((n) => (n.id === nodeId ? { ...n, position } : n));
    set({ graph: { ...graph, nodes } }); // no history push — high-frequency drag updates
  },

  setNodes: (nodes) => {
    const graph = get().graph;
    if (!graph) return;
    set({ graph: { ...graph, nodes } }); // bulk sync from React Flow — no history push
  },

  setEdges: (edges) => {
    const graph = get().graph;
    if (!graph) return;
    set({ graph: { ...graph, edges } });
  },

  connectEdge: (edge) => {
    const graph = get().graph;
    if (!graph) return;
    const graphPast = [...get().graphPast, graph].slice(-GRAPH_HISTORY_LIMIT);
    set({ graph: { ...graph, edges: [...graph.edges, edge], updatedAt: Date.now() }, graphPast, graphFuture: [] });
  },

  removeEdge: (edgeId) => {
    const graph = get().graph;
    if (!graph) return;
    const edge = graph.edges.find((e) => e.id === edgeId);
    const edges = graph.edges.filter((e) => e.id !== edgeId);
    let nodes = graph.nodes;
    if (edge) {
      const descendantIds = getDescendantIds(graph.edges, edge.target);
      const affected = new Set([edge.target, ...descendantIds]);
      nodes = graph.nodes.map((n) =>
        affected.has(n.id) && n.data.kind === "step" ? { ...n, data: { ...n.data, status: "not_configured" as const } } : n,
      );
    }
    const graphPast = [...get().graphPast, graph].slice(-GRAPH_HISTORY_LIMIT);
    set({ graph: { ...graph, nodes, edges, updatedAt: Date.now() }, graphPast, graphFuture: [] });
  },

  setNodeResult: (nodeId, result) => set((s) => ({ nodeResults: { ...s.nodeResults, [nodeId]: result } })),
  setSelectedNode: (selectedNodeId) => set({ selectedNodeId }),

  undoGraph: () => {
    const { graphPast, graph, graphFuture } = get();
    if (graphPast.length === 0 || !graph) return;
    const previous = graphPast[graphPast.length - 1];
    set({ graph: previous, graphPast: graphPast.slice(0, -1), graphFuture: [graph, ...graphFuture] });
  },
  redoGraph: () => {
    const { graphPast, graph, graphFuture } = get();
    if (graphFuture.length === 0 || !graph) return;
    const [next, ...rest] = graphFuture;
    set({ graph: next, graphPast: [...graphPast, graph], graphFuture: rest });
  },
}));
