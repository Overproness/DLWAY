"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import {
  ReactFlow, ReactFlowProvider, Background, Controls, MiniMap, useReactFlow, useKeyPress,
  applyNodeChanges, applyEdgeChanges,
  type Connection, type NodeChange, type EdgeChange, type NodeTypes, type EdgeTypes, type Edge,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { usePrepFlowStore } from "../../../../lib/ml/preprocessing/prepFlowStore";
import { getTransform } from "../../../../lib/ml/preprocessing/registry";
import type { NodeResult, PrepFlowNode } from "../../../../lib/ml/preprocessing/graph/types";
import { SourceNode } from "./SourceNode";
import { StepNode } from "./StepNode";
import { OutputNode } from "./OutputNode";
import { DeletableEdge } from "./DeletableEdge";
import { PALETTE_DRAG_MIME } from "./NodePalette";
import { DATASET_DRAG_MIME } from "../DatasetBrowserPanel";
import { canvasToolProps, useCanvasTool, useNarrowSelectionOnClick } from "../../canvas/canvasTool";
import { CanvasToolPanel } from "../../canvas/CanvasToolSwitch";

const nodeTypes: NodeTypes = { source: SourceNode, step: StepNode, output: OutputNode };
// Registered under "default" — every edge PrepFlowCanvas creates (onConnect above) omits `type`,
// so React Flow already falls back to whichever type is registered as "default"; this transparently
// swaps in the hover-delete-button variant with no per-edge changes needed.
const edgeTypes: EdgeTypes = { default: DeletableEdge };
const EMPTY_NODES: PrepFlowNode[] = [];
const EMPTY_EDGES: Edge[] = [];

// Explicit, high-contrast defaults so a connection is unmistakably visible against the dotted
// background regardless of theme — React Flow's own default stroke is a very light gray that's
// easy to miss, which was read as "the connection didn't work" even when it had.
const EDGE_STYLE = { stroke: "#64748b", strokeWidth: 2 };
const EDGE_WARNING_STYLE = { stroke: "hsl(38 92% 50%)", strokeWidth: 2 };

interface PrepFlowCanvasProps {
  onOpenNodeConfig: (nodeId: string) => void;
}

/** Non-blocking schema-compatibility hint for a join's two inputs (PLAN §3.3): true when neither
 *  connected input's columns share an obviously-matching name. Computed fresh on every render
 *  from the CURRENT inputs — not baked into the edge at connect time — so it disappears the
 *  moment the user picks compatible keys manually in the join panel, instead of permanently
 *  showing a stale "no match" label the user has already resolved. */
function hasNoObviousKeyOverlap(leftId: string | undefined, rightId: string | undefined, nodeResults: Record<string, NodeResult>): boolean {
  if (!leftId || !rightId) return false;
  const left = nodeResults[leftId];
  const right = nodeResults[rightId];
  if (left?.status !== "ok" || right?.status !== "ok") return false;
  const leftCols = new Set(left.df.columns.map((c) => c.name.toLowerCase()));
  return !right.df.columns.some((c) => leftCols.has(c.name.toLowerCase()));
}

function CanvasInner({ onOpenNodeConfig }: PrepFlowCanvasProps) {
  const graph = usePrepFlowStore((s) => s.graph);
  const setNodePosition = usePrepFlowStore((s) => s.setNodePosition);
  const setEdges = usePrepFlowStore((s) => s.setEdges);
  const connectEdge = usePrepFlowStore((s) => s.connectEdge);
  const removeEdge = usePrepFlowStore((s) => s.removeEdge);
  const removeNode = usePrepFlowStore((s) => s.removeNode);
  const setSelectedNode = usePrepFlowStore((s) => s.setSelectedNode);
  const selectedNodeId = usePrepFlowStore((s) => s.selectedNodeId);
  const nodeResults = usePrepFlowStore((s) => s.nodeResults);
  const addNode = usePrepFlowStore((s) => s.addNode);
  const attachDataset = usePrepFlowStore((s) => s.attachDataset);
  const attachedDatasetIds = usePrepFlowStore((s) => s.attachedDatasetIds);
  const { fitView, screenToFlowPosition } = useReactFlow();
  // Select or hand (components/studio/canvas): what dragging on empty canvas does.
  const tool = useCanvasTool();
  const narrowSelection = useNarrowSelectionOnClick();
  const lastCenteredRef = useRef<string | null>(null);
  const isDraggingRef = useRef(false);

  const storeNodes = graph?.nodes ?? EMPTY_NODES;
  const edges = graph?.edges ?? EMPTY_EDGES;

  // Nodes render from LOCAL state, not straight from the store: a drag fires a position
  // NodeChange on every mouse-move frame, and writing each one into the Zustand store would
  // replace `graph` (and every subscriber re-renders — OutlinePanel's topo-sort, StatusBar,
  // PrepFlowGrid, this component itself) 60 times a second, which is exactly what made the
  // canvas feel laggy. Local state absorbs the drag frames; only the final position (dragging
  // === false) is committed to the store. Skips re-syncing from the store while a drag is in
  // flight so an unrelated external update (e.g. a background Run finishing) can't clobber the
  // in-progress drag.
  //
  // The store holds the graph; which nodes are selected, and how large each was measured to be,
  // is the canvas's own (React Flow writes both onto the local nodes). Both carry over a re-sync,
  // so a store update — the nodes of a box selection moved together, a run finishing — neither
  // drops the selection nor makes React Flow measure every node again.
  const [localNodes, setLocalNodes] = useState<PrepFlowNode[]>(storeNodes);
  useEffect(() => {
    if (isDraggingRef.current) return;
    setLocalNodes((prev) => {
      const kept = new Map(prev.map((n) => [n.id, n]));
      return storeNodes.map((node) => {
        const before = kept.get(node.id);
        return before && (before.selected || before.measured) ? ({ ...node, selected: before.selected, measured: before.measured } as PrepFlowNode) : node;
      });
    });
  }, [storeNodes]);

  // Ctrl/Cmd+A selects every node so a bulk Delete/Backspace (deleteKeyCode below) can clear the
  // canvas in one shot — React Flow ships shift-drag box selection and click/multi-click but no
  // "select all". actInsideInputWithModifier:false keeps this from hijacking native text
  // select-all while editing a node's label or a NodeConfigPanel field. Source nodes end up
  // selected too, but they're already exempt from deletion below (attach/detach only), so a
  // select-all-then-delete only clears step/output nodes as intended.
  const selectAllPressed = useKeyPress(["Meta+a", "Control+a"], { actInsideInputWithModifier: false });
  const wasSelectAllPressedRef = useRef(false);
  useEffect(() => {
    if (selectAllPressed && !wasSelectAllPressedRef.current) {
      setLocalNodes((prev) => prev.map((n) => (n.selected ? n : { ...n, selected: true } as PrepFlowNode)));
    }
    wasSelectAllPressedRef.current = selectAllPressed;
  }, [selectAllPressed]);

  useEffect(() => {
    if (!selectedNodeId || selectedNodeId === lastCenteredRef.current) return;
    if (!localNodes.some((n) => n.id === selectedNodeId)) return;
    lastCenteredRef.current = selectedNodeId;
    fitView({ nodes: [{ id: selectedNodeId }], duration: 300, maxZoom: 1.2 });
  }, [selectedNodeId, localNodes, fitView]);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setLocalNodes((prev) => applyNodeChanges(changes.filter((c) => c.type !== "remove"), prev) as PrepFlowNode[]);
    for (const change of changes) {
      if (change.type === "position" && change.position) {
        if (change.dragging) { isDraggingRef.current = true; continue; }
        isDraggingRef.current = false;
        setNodePosition(change.id, change.position);
      } else if (change.type === "remove") {
        const node = localNodes.find((n) => n.id === change.id);
        if (node && node.data.kind !== "source") removeNode(change.id);
      }
    }
  }, [localNodes, removeNode, setNodePosition]);

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    for (const change of changes) {
      if (change.type === "remove") removeEdge(change.id);
    }
    const remaining = changes.filter((c) => c.type !== "remove");
    if (remaining.length) setEdges(applyEdgeChanges(remaining, edges));
  }, [edges, setEdges, removeEdge]);

  const onConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target) return;
    const targetNode = localNodes.find((n) => n.id === connection.target);
    if (!targetNode || targetNode.data.kind !== "step") return;
    const transform = getTransform(targetNode.data.transformId);
    if (!transform) return;

    // Port cardinality (PLAN §3.3): single-input transforms accept exactly one edge; multiInput
    // ones (join/union) accept one edge per distinct handle.
    const existingInputs = edges.filter((e) => e.target === connection.target);
    const maxInputs = transform.multiInput ? Infinity : 1;
    const sameHandleTaken = existingInputs.some((e) => e.targetHandle === connection.targetHandle);
    if (sameHandleTaken || existingInputs.length >= maxInputs) return;

    const edge: Edge = {
      id: `edge-${crypto.randomUUID()}`,
      source: connection.source,
      target: connection.target,
      sourceHandle: connection.sourceHandle,
      targetHandle: connection.targetHandle,
      animated: false,
      style: EDGE_STYLE,
    };
    connectEdge(edge);
  }, [localNodes, edges, connectEdge]);

  // Re-derives each join edge's compatibility hint from CURRENT state on every render (see
  // hasNoObviousKeyOverlap above) instead of trusting a label baked in at connect time — this is
  // also where every edge gets its explicit, high-contrast stroke.
  const displayEdges = useMemo(() => {
    return edges.map((edge) => {
      const targetNode = localNodes.find((n) => n.id === edge.target);
      if (targetNode?.data.kind === "step" && targetNode.data.transformId === "join") {
        const keyPairs = (targetNode.data.params as { keyPairs?: unknown[] }).keyPairs;
        const alreadyConfigured = Array.isArray(keyPairs) && keyPairs.length > 0;
        const leftEdge = edges.find((e) => e.target === edge.target && e.targetHandle === "left");
        const rightEdge = edges.find((e) => e.target === edge.target && e.targetHandle === "right");
        const showWarning = !alreadyConfigured && hasNoObviousKeyOverlap(leftEdge?.source, rightEdge?.source, nodeResults);
        return {
          ...edge,
          label: showWarning ? "No matching column names — pick join keys manually." : undefined,
          style: showWarning ? EDGE_WARNING_STYLE : EDGE_STYLE,
        };
      }
      return { ...edge, style: EDGE_STYLE };
    });
  }, [edges, localNodes, nodeResults]);

  // Drag-and-drop from NodePalette (PLAN §3.2): drop creates an unconfigured node with ZERO
  // params at the cursor position — no auto-populated defaults, matching the redesign's explicit
  // "nothing hardcoded until the user configures it" requirement. Also accepts a drag from
  // DatasetBrowserPanel's "Datasets" tab, attaching the dropped dataset as a Source node right
  // where it was dropped instead of the default cascading auto-placement.
  const onDragOver = useCallback((e: DragEvent) => {
    if (e.dataTransfer.types.includes(PALETTE_DRAG_MIME) || e.dataTransfer.types.includes(DATASET_DRAG_MIME)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
    }
  }, []);

  const onDrop = useCallback((e: DragEvent) => {
    const transformId = e.dataTransfer.getData(PALETTE_DRAG_MIME);
    if (transformId && getTransform(transformId)) {
      e.preventDefault();
      const position = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const node: PrepFlowNode = {
        id: `step-${crypto.randomUUID()}`,
        type: "step",
        position,
        data: { kind: "step", transformId, params: {}, enabled: true, status: "not_configured" },
      };
      addNode(node);
      setSelectedNode(node.id);
      return;
    }

    const datasetPayload = e.dataTransfer.getData(DATASET_DRAG_MIME);
    if (!datasetPayload) return;
    e.preventDefault();
    let dataset: { id: string; name: string };
    try {
      dataset = JSON.parse(datasetPayload);
    } catch {
      return;
    }
    const position = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    if (!attachedDatasetIds.includes(dataset.id)) {
      attachDataset(dataset.id, dataset.name, position);
    }
    setSelectedNode(`source-${dataset.id}`);
  }, [screenToFlowPosition, addNode, setSelectedNode, attachDataset, attachedDatasetIds]);

  return (
    <ReactFlow
      nodes={localNodes}
      edges={displayEdges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      onNodeClick={(event, node) => {
        narrowSelection(event, node);
        setSelectedNode(node.id);
      }}
      onNodeDoubleClick={(_, node) => { if (node.data.kind === "step") onOpenNodeConfig(node.id); }}
      onPaneClick={() => setSelectedNode(null)}
      onDragOver={onDragOver}
      onDrop={onDrop}
      deleteKeyCode={["Backspace", "Delete"]}
      elevateNodesOnSelect={false}
      {...canvasToolProps(tool)}
      fitView
      className="bg-studio-bg"
    >
      <Background gap={16} />
      <CanvasToolPanel />
      <Controls />
      <MiniMap pannable zoomable className="!bg-studio-panel" />
    </ReactFlow>
  );
}

export function PrepFlowCanvas(props: PrepFlowCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}
