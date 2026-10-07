"use client";
import { useCallback, useEffect, useMemo, type DragEvent, type Dispatch, type SetStateAction } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  useReactFlow,
  useStore,
  applyNodeChanges,
  applyEdgeChanges,
  type Connection,
  type NodeChange,
  type EdgeChange,
  type NodeTypes,
  type EdgeTypes,
  type Node,
  type Edge,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { canvasToolProps, useCanvasTool, useNarrowSelectionOnClick } from "@/components/studio/canvas/canvasTool";
import { CanvasToolPanel } from "@/components/studio/canvas/CanvasToolSwitch";
import { useCanvasClipboard } from "@/components/studio/canvas/useCanvasClipboard";
import type { Area } from "@/lib/studio/canvasPlacement";
import { portsOf } from "@/lib/pipelines/adapters/registry";
import { createKindResolver, portKindsCompatible } from "@/lib/pipelines/graph/portKinds";
import { OperationNode } from "./OperationNode";
import { NodeActionsContext } from "./nodeActions";
import { DeletableEdge, type DeletableEdgeData } from "./DeletableEdge";
import type { OperationNodeData } from "./graphMapping";
import { PIPELINE_ASSET_DRAG_MIME, PIPELINE_OPERATION_DRAG_MIME, type DraggedAssetPayload, type DraggedOperationPayload } from "./AssetDragPanel";

const nodeTypes: NodeTypes = { operation: OperationNode };
const edgeTypes: EdgeTypes = { default: DeletableEdge };

interface PipelineCanvasProps {
  nodes: Node<OperationNodeData>[];
  edges: Edge[];
  /** Like React's own state setters: the canvas hands over what changed as a function of the current nodes (edges) and never keeps a
   *  copy of its own — so what it reports can't undo something added meanwhile, however the changes interleave. */
  onNodesUpdate: Dispatch<SetStateAction<Node<OperationNodeData>[]>>;
  onEdgesUpdate: Dispatch<SetStateAction<Edge[]>>;
  /** Bump to fit the whole graph in view (a step was added off-screen, say). */
  fitSignal?: number;
  onOpenNodeConfig: (nodeId: string) => void;
  onDropAsset: (payload: DraggedAssetPayload, position: { x: number; y: number }) => void;
  onDropOperation: (payload: DraggedOperationPayload, position: { x: number; y: number }) => void;
  /** The steps with these ids as clipboard text (and, for a cut, removed); null when there are none. */
  onCopySteps: (ids: string[], cut: boolean) => string | null;
  /** Clipboard text to add as steps around `center`, kept inside `within` — the part of the canvas on screen. */
  onPasteSteps: (text: string, place: { center: { x: number; y: number }; within: Area }) => void;
}

function PipelineCanvasInner({ nodes, edges, onNodesUpdate, onEdgesUpdate, fitSignal, onOpenNodeConfig, onDropAsset, onDropOperation, onCopySteps, onPasteSteps }: PipelineCanvasProps) {
  const { screenToFlowPosition, fitView } = useReactFlow();
  const canvasElement = useStore((state) => state.domNode);

  // Copy, cut and paste of the selected steps. A paste lands where the pointer is over the canvas,
  // else in the middle of what is shown.
  const selectedIds = () => nodes.filter((node) => node.selected).map((node) => node.id);
  useCanvasClipboard(canvasElement, {
    copy: () => onCopySteps(selectedIds(), false),
    cut: () => onCopySteps(selectedIds(), true),
    paste: (text, at) => {
      const rect = canvasElement?.getBoundingClientRect();
      if (!rect) return;
      const from = screenToFlowPosition({ x: rect.left + 24, y: rect.top + 56 });
      const to = screenToFlowPosition({ x: rect.right - 24, y: rect.bottom - 24 });
      onPasteSteps(text, {
        center: screenToFlowPosition(at ?? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }),
        within: { left: from.x, top: from.y, right: to.x, bottom: to.y },
      });
    },
  });
  // Select or hand (components/studio/canvas): what dragging on empty canvas does.
  const tool = useCanvasTool();
  const narrowSelection = useNarrowSelectionOnClick();

  // Fit the graph in view when asked, once the node that prompted it has been drawn.
  useEffect(() => {
    if (!fitSignal) return;
    const frame = requestAnimationFrame(() => void fitView({ duration: 250, padding: 0.25 }));
    return () => cancelAnimationFrame(frame);
  }, [fitSignal, fitView]);

  // React Flow reports one gesture as several changes in the same tick (deleting a node removes the node AND its edges), and
  // measures nodes as they appear. Each change is handed over as an update of the current state, so they queue up in order
  // and none can undo another — or a step added from outside in between.
  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      onNodesUpdate((current) => applyNodeChanges(changes, current) as Node<OperationNodeData>[]);
      const removed = new Set(changes.filter((c) => c.type === "remove").map((c) => c.id));
      if (removed.size > 0) onEdgesUpdate((current) => current.filter((e) => !removed.has(e.source) && !removed.has(e.target)));
    },
    [onNodesUpdate, onEdgesUpdate],
  );

  const onEdgesChange = useCallback((changes: EdgeChange[]) => onEdgesUpdate((current) => applyEdgeChanges(changes, current)), [onEdgesUpdate]);

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target || !connection.targetHandle) return;
      const edge: Edge = {
        id: `e-${crypto.randomUUID()}`,
        source: connection.source,
        target: connection.target,
        sourceHandle: connection.sourceHandle,
        targetHandle: connection.targetHandle,
      };
      // Reject a second edge into an already-connected input port — every registered adapter's
      // input ports this pass are single-connection (no join/union-style multi-input operation
      // exists yet in the Pipelines catalogue).
      onEdgesUpdate((current) => (current.some((e) => e.target === connection.target && e.targetHandle === connection.targetHandle) ? current : [...current, edge]));
    },
    [onEdgesUpdate],
  );

  // A wire may only join compatible artifact kinds (a Dataset can't feed a model input), and
  // never a node to itself — rejected while drawing, rather than only reported later in the Run panel.
  const isValidConnection = useCallback(
    (connection: Connection | Edge) => {
      if (connection.source === connection.target) return false;
      const dataOf = (nodeId: string) => nodes.find((n) => n.id === nodeId)?.data;
      const sourcePort = portsOf(dataOf(connection.source)?.operationId ?? "", dataOf(connection.source)?.config)?.outputs.find((p) => p.name === connection.sourceHandle);
      const targetPort = portsOf(dataOf(connection.target)?.operationId ?? "", dataOf(connection.target)?.config)?.inputs.find((p) => p.name === connection.targetHandle);
      if (!sourcePort || !targetPort) return false;
      // What comes out of a control step (Branch, Merge) is whatever went in, so the wire's real kind is found by following it back.
      const kindOf = createKindResolver(
        nodes.map((n) => ({
          id: n.id,
          operationId: n.data.operationId,
          config: n.data.config,
        })),
        edges.map((e) => ({
          sourceNodeId: e.source,
          sourcePort: e.sourceHandle ?? "",
          targetNodeId: e.target,
          targetPort: e.targetHandle ?? "",
        })),
      );
      return portKindsCompatible(kindOf(connection.source, sourcePort.name) ?? sourcePort.kind, targetPort.kind);
    },
    [nodes, edges],
  );

  const onDragOver = useCallback((e: DragEvent) => {
    if (e.dataTransfer.types.includes(PIPELINE_ASSET_DRAG_MIME) || e.dataTransfer.types.includes(PIPELINE_OPERATION_DRAG_MIME)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  }, []);

  const onDrop = useCallback(
    (e: DragEvent) => {
      const assetRaw = e.dataTransfer.getData(PIPELINE_ASSET_DRAG_MIME);
      const operationRaw = e.dataTransfer.getData(PIPELINE_OPERATION_DRAG_MIME);
      if (!assetRaw && !operationRaw) return;
      e.preventDefault();
      const position = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      if (assetRaw) onDropAsset(JSON.parse(assetRaw) as DraggedAssetPayload, position);
      else onDropOperation(JSON.parse(operationRaw) as DraggedOperationPayload, position);
    },
    [screenToFlowPosition, onDropAsset, onDropOperation],
  );

  // An edge's delete button removes it from whatever the edges are by then.
  const displayEdges: Edge[] = edges.map((e) => ({
    ...e,
    data: {
      ...(e.data as DeletableEdgeData | undefined),
      onDelete: (edgeId: string) => onEdgesUpdate((current) => current.filter((x) => x.id !== edgeId)),
    },
  }));

  const actions = useMemo(() => ({ openSettings: onOpenNodeConfig }), [onOpenNodeConfig]);

  return (
    <NodeActionsContext.Provider value={actions}>
      <ReactFlow
        nodes={nodes}
        edges={displayEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        onNodeClick={narrowSelection}
        onNodeDoubleClick={(_, node) => onOpenNodeConfig(node.id)}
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
    </NodeActionsContext.Provider>
  );
}

export function PipelineCanvas(props: PipelineCanvasProps) {
  return (
    <ReactFlowProvider>
      <PipelineCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
