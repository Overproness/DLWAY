"use client";
import { useCallback, useEffect, useRef, type DragEvent } from "react";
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
import { portsOf } from "@/lib/pipelines/adapters/registry";
import { createKindResolver, portKindsCompatible } from "@/lib/pipelines/graph/portKinds";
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

  // React Flow reports one gesture as several changes in the same tick (deleting a node removes the node AND its edges).
  // Each is applied to the latest result of the one before — not to the props of the last render, which would let the
  // later change undo the earlier one and leave, say, an edge pointing at a node that is gone.
  const latest = useRef({ nodes, edges });
  useEffect(() => {
    latest.current = { nodes, edges };
  }, [nodes, edges]);
  const emit = useCallback(
    (next: { nodes: Node<OperationNodeData>[]; edges: Edge[] }) => {
      latest.current = next;
      onChange(next);
    },
    [onChange],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const nextNodes = applyNodeChanges(changes, latest.current.nodes) as Node<OperationNodeData>[];
      const ids = new Set(nextNodes.map((n) => n.id));
      emit({ nodes: nextNodes, edges: latest.current.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) });
    },
    [emit],
  );

  const onEdgesChange = useCallback((changes: EdgeChange[]) => emit({ nodes: latest.current.nodes, edges: applyEdgeChanges(changes, latest.current.edges) }), [emit]);

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target || !connection.targetHandle) return;
      // Reject a second edge into an already-connected input port — every registered adapter's
      // input ports this pass are single-connection (no join/union-style multi-input operation
      // exists yet in the Pipelines catalogue).
      const alreadyConnected = latest.current.edges.some((e) => e.target === connection.target && e.targetHandle === connection.targetHandle);
      if (alreadyConnected) return;
      const edge: Edge = {
        id: `e-${crypto.randomUUID()}`,
        source: connection.source,
        target: connection.target,
        sourceHandle: connection.sourceHandle,
        targetHandle: connection.targetHandle,
      };
      emit({ nodes: latest.current.nodes, edges: [...latest.current.edges, edge] });
    },
    [emit],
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
        nodes.map((n) => ({ id: n.id, operationId: n.data.operationId, config: n.data.config })),
        edges.map((e) => ({ sourceNodeId: e.source, sourcePort: e.sourceHandle ?? "", targetNodeId: e.target, targetPort: e.targetHandle ?? "" })),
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

  // Each edge's delete button needs the CURRENT nodes/edges closure, not whatever it captured at
  // connection time — rebuilt on every render rather than only at onConnect, or a delete click
  // after other edits would operate on a stale edges array.
  const displayEdges: Edge[] = edges.map((e) => ({
    ...e,
    data: { ...(e.data as DeletableEdgeData | undefined), onDelete: (edgeId: string) => emit({ nodes: latest.current.nodes, edges: latest.current.edges.filter((x) => x.id !== edgeId) }) },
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
