"use client";
import { useCallback, type DragEvent } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  useReactFlow,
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
import { getOperationAdapter } from "@/lib/pipelines/adapters/registry";
import { portKindsCompatible } from "@/lib/pipelines/graph/portKinds";
import { OperationNode } from "./OperationNode";
import { DeletableEdge, type DeletableEdgeData } from "./DeletableEdge";
import type { OperationNodeData } from "./graphMapping";
import { PIPELINE_ASSET_DRAG_MIME, PIPELINE_OPERATION_DRAG_MIME, type DraggedAssetPayload, type DraggedOperationPayload } from "./AssetDragPanel";

const nodeTypes: NodeTypes = { operation: OperationNode };
const edgeTypes: EdgeTypes = { default: DeletableEdge };

interface PipelineCanvasProps {
  nodes: Node<OperationNodeData>[];
  edges: Edge[];
  onChange: (next: { nodes: Node<OperationNodeData>[]; edges: Edge[] }) => void;
  onOpenNodeConfig: (nodeId: string) => void;
  onDropAsset: (payload: DraggedAssetPayload, position: { x: number; y: number }) => void;
  onDropOperation: (payload: DraggedOperationPayload, position: { x: number; y: number }) => void;
}

function PipelineCanvasInner({ nodes, edges, onChange, onOpenNodeConfig, onDropAsset, onDropOperation }: PipelineCanvasProps) {
  const { screenToFlowPosition } = useReactFlow();

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => onChange({ nodes: applyNodeChanges(changes, nodes) as Node<OperationNodeData>[], edges }),
    [nodes, edges, onChange],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => onChange({ nodes, edges: applyEdgeChanges(changes, edges) }),
    [nodes, edges, onChange],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target || !connection.targetHandle) return;
      // Reject a second edge into an already-connected input port — every registered adapter's
      // input ports this pass are single-connection (no join/union-style multi-input operation
      // exists yet in the Pipelines catalogue).
      const alreadyConnected = edges.some((e) => e.target === connection.target && e.targetHandle === connection.targetHandle);
      if (alreadyConnected) return;
      const edge: Edge = {
        id: `e-${crypto.randomUUID()}`,
        source: connection.source,
        target: connection.target,
        sourceHandle: connection.sourceHandle,
        targetHandle: connection.targetHandle,
      };
      onChange({ nodes, edges: [...edges, edge] });
    },
    [nodes, edges, onChange],
  );

  // A wire may only join compatible artifact kinds (a Dataset can't feed a model input), and
  // never a node to itself — rejected while drawing, rather than only reported later in the Run panel.
  const isValidConnection = useCallback(
    (connection: Connection | Edge) => {
      if (connection.source === connection.target) return false;
      const operationOf = (nodeId: string) => nodes.find((n) => n.id === nodeId)?.data.operationId;
      const sourceAdapter = getOperationAdapter(operationOf(connection.source) ?? "");
      const targetAdapter = getOperationAdapter(operationOf(connection.target) ?? "");
      const sourcePort = sourceAdapter?.outputPorts.find((p) => p.name === connection.sourceHandle);
      const targetPort = targetAdapter?.inputPorts.find((p) => p.name === connection.targetHandle);
      return !!sourcePort && !!targetPort && portKindsCompatible(sourcePort.kind, targetPort.kind);
    },
    [nodes],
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

  // Each edge's delete button needs the CURRENT nodes/edges closure, not whatever it captured at
  // connection time — rebuilt on every render rather than only at onConnect, or a delete click
  // after other edits would operate on a stale edges array.
  const displayEdges: Edge[] = edges.map((e) => ({
    ...e,
    data: { ...(e.data as DeletableEdgeData | undefined), onDelete: (edgeId: string) => onChange({ nodes, edges: edges.filter((x) => x.id !== edgeId) }) },
  }));

  return (
    <ReactFlow
      nodes={nodes}
      edges={displayEdges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      isValidConnection={isValidConnection}
      onNodeDoubleClick={(_, node) => onOpenNodeConfig(node.id)}
      onDragOver={onDragOver}
      onDrop={onDrop}
      deleteKeyCode={["Backspace", "Delete"]}
      elevateNodesOnSelect={false}
      fitView
      className="bg-studio-bg"
    >
      <Background gap={16} />
      <Controls />
      <MiniMap pannable zoomable className="!bg-studio-panel" />
    </ReactFlow>
  );
}

export function PipelineCanvas(props: PipelineCanvasProps) {
  return (
    <ReactFlowProvider>
      <PipelineCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
