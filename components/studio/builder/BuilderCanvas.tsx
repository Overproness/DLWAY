// Core types and main canvas component for the model builder — built on
// @xyflow/react (React Flow), matching the convention already established by
// PrepFlowPanel/canvas/PrepFlowCanvas.tsx so every node-graph editor in the
// Studio shares one canvas library.

import { useState, useCallback, useRef, useEffect, useMemo, memo, type Dispatch, type SetStateAction } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  MiniMap,
  useReactFlow,
  useViewport,
  applyNodeChanges,
  ConnectionLineType,
  type Node as RFNode,
  type Edge as RFEdge,
  type NodeChange,
  type EdgeChange,
  type Connection as RFConnection,
  type NodeTypes,
  type EdgeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { getLayerDef, getDefaultConfig } from "./layerRegistry";
import { BuilderNode, type BuilderNodeFlowData } from "./BuilderNode";
import { BuilderEdge, type BuilderEdgeData } from "./BuilderEdge";
import { LayerPalette } from "./LayerPalette";
import { PropertiesPanel, inferTaskType, DEFAULT_LOSS_BY_TASK_TYPE } from "./PropertiesPanel";
import {
  generateTFJSCode,
  topoSort,
  collectOutputHeads,
  computeLabelValues,
  type GenerateTFJSCodeOptions,
  type BoundDataset,
} from "./tfCodeGenerator";
import {
  estimateModelResources,
  formatNumber,
  formatBytes,
  getResourceStatus,
  type ModelEstimate,
} from "./resourceEstimator";
import { TEMPLATES, instantiateTemplate } from "./templates";
import type { DatasetMLSchema } from "@/lib/dataHub/schema/mlSchema";
import { nonFeatureColumnNames } from "@/lib/dataHub/schema/mlSchema";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@/components/ui/resizable";
import type { ImperativePanelHandle } from "react-resizable-panels";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  ZoomIn,
  ZoomOut,
  Maximize,
  Grid3X3,
  Lock,
  Unlock,
  Code,
  CheckCircle,
  LayoutGrid,
  Undo2,
  Redo2,
  Trash2,
  Upload,
  Download,
  X,
  Map as MapIcon,
  Database,
  Play,
  AlertTriangle,
  RotateCcw,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
} from "lucide-react";
import { toast } from "sonner";
import {
  getActiveProject,
  setActiveAsset,
  subscribeProject,
  upsertAsset,
} from "@/lib/project-store";
import { AddToPipelineMenu } from "@/components/studio/pipelines/AddToPipelineMenu";
import { stepForAsset, suggestedPipelineName } from "@/lib/pipelines/operations/addToPipeline";
import { applyFileChanges } from "@/lib/workspace-store";
import { generatePythonModelCode } from "./pythonCodeGenerator";

// ─── Minimap node coloring ────────────────────────────────────────────────
// Category → hex color mapping (SVG/canvas fill needs an actual color value,
// not a Tailwind class). Kept in sync with layerRegistry.ts's category
// palette so the minimap and the node/palette chips agree on which hue
// represents which category, instead of two independent guesses.
const MINIMAP_CATEGORY_COLORS: Record<string, string> = {
  "Input/Output": "#3b82f6",
  "Core": "hsl(var(--primary))",
  "Convolutional": "#a855f7",
  "Recurrent": "#f59e0b",
  "Attention / Transformer": "#f43f5e",
  "Normalization": "#ec4899",
  "Regularization": "#f97316",
  "Pooling": "#06b6d4",
  "Activation": "#84cc16",
  "Merge/Split": "#6366f1",
  "Loss": "#ef4444",
  "Optimizer": "#10b981",
  "Utility": "#78716c",
};
const MINIMAP_DEFAULT_COLOR = "hsl(var(--muted-foreground))";

function getMinimapNodeColor(node: RFNode<BuilderNodeFlowData>): string {
  const category = getLayerDef(node.data.nodeType)?.category;
  return (category && MINIMAP_CATEGORY_COLORS[category]) || MINIMAP_DEFAULT_COLOR;
}

export interface BuilderNodeData {
  id: string;
  type: string;
  x: number;
  y: number;
  config: Record<string, string | number>;
}

export interface Connection {
  id: string;
  fromNode: string;
  fromPort: number;
  toNode: string;
  toPort: number;
}

export interface SharedDataset {
  name: string;
  headers: string[];
  rows: (string | number)[][];
  records: Record<string, string | number>[];
  queryBacked?: boolean;
  databaseToken?: string;
  serverDatasetId?: string;
  /** Target column(s)/image shape carried through from PrepFlow (see lib/dataHub/materialize.ts).
   *  DataSource (components/studio/StudioShell.tsx's activeDataset) structurally satisfies this — sharedDataset
   *  is always really a DataSource under the hood. */
  modelMeta?: {
    targetColumns?: string[];
    imageShape?: [number, number, number];
  };
  /** The Schema Editor's saved ML column roles (lib/dataHub/schema/mlSchema.ts) — see
   *  DataSource.mlSchema's own doc comment. Used to suggest a default target column (the
   *  target-hint banner below) when PrepFlow's modelMeta hasn't already set one, and by
   *  tfCodeGenerator.ts/classicalCodeGenerator.ts to exclude id/timestamp/group/ignore/unresolved
   *  columns from the auto-computed feature set. */
  mlSchema?: DatasetMLSchema;
}

interface PersistedModelGraph {
  nodes: BuilderNodeData[];
  connections: Connection[];
  viewport: {
    pan: { x: number; y: number };
    zoom: number;
    gridSnap: boolean;
  };
  training: {
    modelName: string;
    checkpointFrequency: number;
    resume: boolean;
    epochs?: number;
    batchSize?: number;
    shuffle?: boolean;
    earlyStoppingEnabled?: boolean;
    earlyStoppingPatience?: number;
  };
  datasetId?: string;
}

let _nodeId = 1000;
function nextId() {
  return `node_${_nodeId++}_${Date.now()}`;
}

const nodeTypes: NodeTypes = { layer: BuilderNode };
// Registered under "default" — every edge this canvas creates omits `type`,
// so React Flow falls back to whichever type is registered as "default".
const edgeTypes: EdgeTypes = { default: BuilderEdge };

const EDGE_STYLE = { stroke: "hsl(var(--primary))", strokeWidth: 1.5, opacity: 0.7 };

function toFlowNodes(
  ns: BuilderNodeData[],
  selected: Set<string>,
  sharedDataset: SharedDataset | null | undefined,
): RFNode<BuilderNodeFlowData>[] {
  return ns.map((n) => ({
    id: n.id,
    type: "layer",
    position: { x: n.x, y: n.y },
    selected: selected.has(n.id),
    data: {
      nodeType: n.type,
      config: n.config,
      sharedDataset: n.type === "input" ? sharedDataset : undefined,
    },
  }));
}

// Small leaf component so the zoom-percentage readout subscribes to React
// Flow's viewport on its own — isolating that per-frame subscription here
// keeps the rest of the toolbar (and the whole canvas tree) from re-rendering
// on every pan/zoom tick.
function ZoomLabel() {
  const { zoom } = useViewport();
  return (
    <span className="text-[10px] text-muted-foreground w-10 text-center">
      {Math.round(zoom * 100)}%
    </span>
  );
}

interface FlowCanvasProps {
  nodes: BuilderNodeData[];
  connections: Connection[];
  selectedNodes: Set<string>;
  setSelectedNodes: Dispatch<SetStateAction<Set<string>>>;
  sharedDataset: SharedDataset | null | undefined;
  locked: boolean;
  gridSnap: boolean;
  showMinimap: boolean;
  addNode: (
    type: string,
    x?: number,
    y?: number,
    configOverrides?: Record<string, string | number>,
  ) => void;
  removeNodes: (ids: Set<string>) => void;
  onCommitPosition: (id: string, x: number, y: number) => void;
  addConnection: (fromNode: string, fromPort: number, toNode: string, toPort: number) => void;
  removeConnection: (id: string) => void;
}

// Owns React Flow's own per-frame node/edge state in isolation from the rest
// of the canvas UI (toolbar, palette, properties panel). A node drag fires a
// position change on every mousemove — if that state lived in the same
// component as the toolbar/palette, every one of those frames would re-render
// the whole tree (palette included, which lists every layer type), which is
// exactly what made dragging feel laggy/jumpy. Memoized so unrelated parent
// re-renders (e.g. typing the model name) don't touch this either.
const FlowCanvas = memo(function FlowCanvas({
  nodes,
  connections,
  selectedNodes,
  setSelectedNodes,
  sharedDataset,
  locked,
  gridSnap,
  showMinimap,
  addNode,
  removeNodes,
  onCommitPosition,
  addConnection,
  removeConnection,
}: FlowCanvasProps) {
  const { screenToFlowPosition } = useReactFlow();
  const isDraggingRef = useRef(false);

  // Nodes render from LOCAL state, not straight from canonical `nodes`: see
  // the module comment on toFlowNodes/BuilderCanvas for why. Only the final
  // position is committed (via onCommitPosition) on drag-end.
  const [localNodes, setLocalNodes] = useState<RFNode<BuilderNodeFlowData>[]>([]);
  useEffect(() => {
    if (isDraggingRef.current) return;
    setLocalNodes(toFlowNodes(nodes, selectedNodes, sharedDataset));
  }, [nodes, selectedNodes, sharedDataset]);

  const localEdges = useMemo<RFEdge<BuilderEdgeData>[]>(
    () =>
      connections.map((c) => ({
        id: c.id,
        source: c.fromNode,
        sourceHandle: String(c.fromPort),
        target: c.toNode,
        targetHandle: String(c.toPort),
        type: "default",
        style: EDGE_STYLE,
        data: { onDelete: removeConnection },
      })),
    [connections, removeConnection],
  );

  const isValidConnection = useCallback(
    (conn: RFConnection | RFEdge) => {
      const source = conn.source;
      const target = conn.target;
      if (!source || !target || source === target) return false;
      if (connections.some((c) => c.fromNode === source && c.toNode === target)) return false;
      const targetHandle = "targetHandle" in conn ? conn.targetHandle : null;
      if (
        targetHandle != null &&
        connections.some((c) => c.toNode === target && String(c.toPort) === targetHandle)
      )
        return false;
      return true;
    },
    [connections],
  );

  const onConnect = useCallback(
    (conn: RFConnection) => {
      if (!conn.source || !conn.target) return;
      addConnection(
        conn.source,
        Number(conn.sourceHandle ?? 0),
        conn.target,
        Number(conn.targetHandle ?? 0),
      );
    },
    [addConnection],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      setLocalNodes(
        (prev) =>
          applyNodeChanges(
            changes.filter((c) => c.type !== "remove"),
            prev,
          ) as RFNode<BuilderNodeFlowData>[],
      );
      const removedIds = new Set<string>();
      for (const change of changes) {
        if (change.type === "position" && change.position) {
          if (change.dragging) {
            isDraggingRef.current = true;
            continue;
          }
          isDraggingRef.current = false;
          onCommitPosition(change.id, change.position.x, change.position.y);
        } else if (change.type === "select") {
          setSelectedNodes((prev) => {
            const next = new Set(prev);
            if (change.selected) next.add(change.id);
            else next.delete(change.id);
            return next;
          });
        } else if (change.type === "remove") {
          removedIds.add(change.id);
        }
      }
      if (removedIds.size > 0) removeNodes(removedIds);
    },
    [onCommitPosition, removeNodes, setSelectedNodes],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      for (const change of changes) {
        if (change.type === "remove") removeConnection(change.id);
      }
    },
    [removeConnection],
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const type = e.dataTransfer.getData("layer-type");
      if (!type || locked) return;
      const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      addNode(type, pos.x - 90, pos.y - 30);
    },
    [addNode, locked, screenToFlowPosition],
  );

  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }, []);

  return (
    <div className="flex-1 relative">
      <ReactFlow
        nodes={localNodes}
        edges={localEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        onPaneClick={() => setSelectedNodes(new Set())}
        onDrop={onDrop}
        onDragOver={onDragOver}
        deleteKeyCode={["Backspace", "Delete"]}
        nodesDraggable={!locked}
        nodesConnectable={!locked}
        elementsSelectable={!locked}
        snapToGrid={gridSnap}
        snapGrid={[20, 20]}
        panOnScroll
        connectionLineType={ConnectionLineType.Bezier}
        connectionLineStyle={{ stroke: "hsl(var(--primary))", strokeWidth: 2 }}
        minZoom={0.2}
        maxZoom={3}
        elevateNodesOnSelect={false}
        className="bg-studio-bg"
      >
        <Background gap={20} />
        {showMinimap && nodes.length > 0 && (
          <MiniMap nodeColor={getMinimapNodeColor} pannable zoomable className="!bg-studio-panel" />
        )}
      </ReactFlow>

      {/* Empty state */}
      {nodes.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="text-center text-muted-foreground/50">
            <p className="text-lg font-semibold">Drag layers from the palette</p>
            <p className="text-sm mt-1">or load a template · Import JSON · Export JSON</p>
          </div>
        </div>
      )}
    </div>
  );
});

interface BuilderCanvasProps {
  onGenerateCode?: (code: string, filename?: string) => void;
  sharedDataset?: SharedDataset | null;
  runtimeTarget?: "browser" | "remote";
  remoteRuntimeStatus?: "disconnected" | "connecting" | "ready" | "running" | "reconnecting" | "error";
}

export function BuilderCanvas(props: BuilderCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

function CanvasInner({ onGenerateCode, sharedDataset, runtimeTarget = "browser", remoteRuntimeStatus = "disconnected" }: BuilderCanvasProps) {
  const { screenToFlowPosition, fitView, zoomIn, zoomOut, getViewport, setViewport } =
    useReactFlow();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const remoteRuntimeUnavailable = runtimeTarget === "remote" && remoteRuntimeStatus !== "ready";

  const [nodes, setNodes] = useState<BuilderNodeData[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [selectedNodes, setSelectedNodes] = useState<Set<string>>(new Set());
  const [gridSnap, setGridSnap] = useState(true);
  const [locked, setLocked] = useState(false);
  const [researchAuthority, setResearchAuthority] = useState(false);
  const [history, setHistory] = useState<
    { nodes: BuilderNodeData[]; connections: Connection[] }[]
  >([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  // JSON import/export modal state
  const [jsonModalMode, setJsonModalMode] = useState<"export" | "import" | null>(null);
  const [jsonText, setJsonText] = useState("");
  const [showMinimap, setShowMinimap] = useState(true);
  const [graphAssetId, setGraphAssetId] = useState<string | null>(null);
  const restoredGraphIdRef = useRef<string | null>(null);

  // ─── History ──────────────────────────────────────────────
  const pushHistory = useCallback(
    (n: BuilderNodeData[], c: Connection[]) => {
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIdx + 1);
        return [
          ...sliced,
          { nodes: structuredClone(n), connections: structuredClone(c) },
        ];
      });
      setHistoryIdx((prev) => prev + 1);
    },
    [historyIdx],
  );

  const undo = useCallback(() => {
    if (historyIdx <= 0) return;
    const prev = history[historyIdx - 1];
    setNodes(prev.nodes);
    setConnections(prev.connections);
    setHistoryIdx(historyIdx - 1);
  }, [history, historyIdx]);

  const redo = useCallback(() => {
    if (historyIdx >= history.length - 1) return;
    const next = history[historyIdx + 1];
    setNodes(next.nodes);
    setConnections(next.connections);
    setHistoryIdx(historyIdx + 1);
  }, [history, historyIdx]);

  // ─── hint dismissed state ─────────────────────────────────
  const [hintDismissed, setHintDismissed] = useState(false);
  const [outputHintDismissed, setOutputHintDismissed] = useState(false);
  useEffect(() => {
    setHintDismissed(false);
    setOutputHintDismissed(false);
  }, [sharedDataset?.name]);

  // ─── Node CRUD ────────────────────────────────────────────
  const addNode = useCallback(
    (
      type: string,
      x?: number,
      y?: number,
      configOverrides?: Record<string, string | number>,
    ) => {
      if (locked) return;
      const config = { ...getDefaultConfig(type), ...configOverrides };
      let pos: { x: number; y: number };
      if (x !== undefined && y !== undefined) {
        pos = { x, y };
      } else {
        const rect = wrapperRef.current?.getBoundingClientRect();
        pos = screenToFlowPosition(
          rect
            ? { x: rect.left + rect.width / 2 - 90, y: rect.top + rect.height / 2 - 30 }
            : { x: 400, y: 300 },
        );
      }
      const newNode: BuilderNodeData = { id: nextId(), type, x: pos.x, y: pos.y, config };
      setNodes((prev) => {
        const n = [...prev, newNode];
        pushHistory(n, connections);
        return n;
      });
      setSelectedNodes(new Set([newNode.id]));
    },
    [locked, connections, pushHistory, screenToFlowPosition],
  );

  const removeNodes = useCallback(
    (ids: Set<string>) => {
      if (locked) return;
      setNodes((prev) => {
        const n = prev.filter((nd) => !ids.has(nd.id));
        const c = connections.filter(
          (cn) => !ids.has(cn.fromNode) && !ids.has(cn.toNode),
        );
        setConnections(c);
        pushHistory(n, c);
        return n;
      });
      setSelectedNodes(new Set());
    },
    [locked, connections, pushHistory],
  );

  // Single-node wrapper so PropertiesPanel (memoized) can be handed a stable
  // callback instead of a fresh `() => removeNodes(new Set([id]))` closure on
  // every render.
  const removeNode = useCallback((id: string) => removeNodes(new Set([id])), [removeNodes]);

  const updateNodeConfig = useCallback(
    (id: string, key: string, value: string | number) => {
      setNodes((prev) =>
        prev.map((n) =>
          n.id === id ? { ...n, config: { ...n.config, [key]: value } } : n,
        ),
      );
    },
    [],
  );

  // ─── Connections ──────────────────────────────────────────
  const addConnection = useCallback(
    (fromNode: string, fromPort: number, toNode: string, toPort: number) => {
      if (fromNode === toNode) return;
      if (connections.some((c) => c.fromNode === fromNode && c.toNode === toNode)) return;
      const c: Connection = {
        id: `conn_${Date.now()}_${Math.random()}`,
        fromNode,
        fromPort,
        toNode,
        toPort,
      };
      setConnections((prev) => {
        const nc = [...prev, c];
        pushHistory(nodes, nc);
        return nc;
      });
    },
    [connections, nodes, pushHistory],
  );

  const removeConnection = useCallback(
    (id: string) => {
      setConnections((prev) => {
        const nc = prev.filter((c) => c.id !== id);
        pushHistory(nodes, nc);
        return nc;
      });
    },
    [nodes, pushHistory],
  );

  // Commits a node's final position (drag-end only — FlowCanvas absorbs every
  // intermediate drag frame in its own local state, see its module comment).
  const onCommitPosition = useCallback(
    (id: string, x: number, y: number) => {
      setNodes((prev) => {
        const n = prev.map((nd) => (nd.id === id ? { ...nd, x, y } : nd));
        pushHistory(n, connections);
        return n;
      });
    },
    [connections, pushHistory],
  );

  // ─── Template loading ─────────────────────────────────────
  const loadTemplate = useCallback(
    (templateIdx: number) => {
      const template = TEMPLATES[templateIdx];
      if (!template) return;
      const { nodes: tNodes, connections: tConns } = instantiateTemplate(template);
      setNodes(tNodes);
      setConnections(tConns);
      setSelectedNodes(new Set());
      pushHistory(tNodes, tConns);
      toast.success(`Loaded "${template.name}" template`);
    },
    [pushHistory],
  );

  // ─── Auto-layout ──────────────────────────────────────────
  const autoLayout = useCallback(() => {
    const sorted = [...nodes];
    const inDeg = new Map<string, number>();
    const adj = new Map<string, string[]>();
    for (const n of sorted) {
      inDeg.set(n.id, 0);
      adj.set(n.id, []);
    }
    for (const c of connections) {
      adj.get(c.fromNode)?.push(c.toNode);
      inDeg.set(c.toNode, (inDeg.get(c.toNode) || 0) + 1);
    }
    const queue = sorted.filter((n) => (inDeg.get(n.id) || 0) === 0).map((n) => n.id);
    const order: string[] = [];
    while (queue.length) {
      const cur = queue.shift()!;
      order.push(cur);
      for (const next of adj.get(cur) || []) {
        const d = (inDeg.get(next) || 1) - 1;
        inDeg.set(next, d);
        if (d === 0) queue.push(next);
      }
    }

    const positioned = new Map<string, { x: number; y: number }>();
    let row = 0;
    const colTracker = new Map<number, number>();
    for (const id of order) {
      const parents = connections.filter((c) => c.toNode === id).map((c) => c.fromNode);
      const parentRows = parents.map((p) => {
        const pp = positioned.get(p);
        return pp ? Math.floor(pp.y / 120) : -1;
      });
      const r = parentRows.length > 0 ? Math.max(...parentRows) + 1 : row;
      const col = colTracker.get(r) || 0;
      colTracker.set(r, col + 1);
      positioned.set(id, { x: 300 + col * 240, y: 60 + r * 120 });
    }
    for (const n of nodes) {
      if (!positioned.has(n.id)) positioned.set(n.id, { x: n.x, y: n.y });
    }

    setNodes((prev) =>
      prev.map((n) => {
        const p = positioned.get(n.id);
        return p ? { ...n, x: p.x, y: p.y } : n;
      }),
    );
    pushHistory(nodes, connections);
  }, [nodes, connections, pushHistory]);

  // ─── Validate ─────────────────────────────────────────────
  const validate = useCallback(() => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const inputNodes = nodes.filter((n) => n.type === "input");
    if (inputNodes.length === 0) errors.push("No Input node found");

    for (const node of nodes) {
      const def = getLayerDef(node.type);
      if (!def) continue;
      if (def.inputs > 0) {
        const incoming = connections.filter((c) => c.toNode === node.id);
        if (incoming.length === 0) {
          errors.push(`${def.label} (${node.id.slice(-6)}) has no input connection`);
        }
      }
    }

    // Final-layer / Output-node mismatch — tfCodeGenerator.ts's single-output tf.sequential()
    // path never auto-sizes the last layer to match the target column (only multi-output graphs
    // get an auto-generated Dense head per Output node, see tfCodeGenerator.ts's module comment
    // on collectOutputHeads()) — the user's hand-placed final layer's units/activation has to
    // already match, or model.fit() throws a shape-mismatch error at Train time. Only checked for
    // a single configured Output node with a bound dataset, since that's the only case where both
    // "what the graph will build" and "what the data needs" are knowable ahead of time.
    if (sharedDataset) {
      const outputHeads = collectOutputHeads(nodes);
      if (outputHeads.length === 1) {
        const head = outputHeads[0];
        // Mirrors tfCodeGenerator.ts's own moduleNodes construction for the sequential path: the
        // topo-sorted, non-Loss/Optimizer/Utility, non-Input/Output nodes get stacked in order —
        // its last entry is the layer whose output shape the Output node's expectations apply to.
        const moduleNodes = topoSort(nodes, connections).filter((n) => {
          if (n.type === "input" || n.type === "output") return false;
          const category = getLayerDef(n.type)?.category;
          return category !== "Loss" && category !== "Optimizer" && category !== "Utility";
        });
        const finalLayer = [...moduleNodes].reverse().find((n) => getLayerDef(n.type)?.fields.some((f) => f.key === "units"));
        if (finalLayer) {
          const boundDataset: BoundDataset = {
            name: sharedDataset.name,
            headers: sharedDataset.headers,
            rows: sharedDataset.rows,
            records: sharedDataset.records,
          };
          const expectedUnits =
            head.taskType === "regression" ? 1 : head.taskType === "binary" ? 1 : computeLabelValues(boundDataset, head.targetColumn).length;
          const expectedActivation = head.taskType === "regression" ? "linear" : head.taskType === "binary" ? "sigmoid" : "softmax";
          const actualUnits = Number(finalLayer.config.units);
          const actualActivation = String(finalLayer.config.activation ?? "");
          const def = getLayerDef(finalLayer.type);
          if (Number.isFinite(actualUnits) && expectedUnits > 0 && actualUnits !== expectedUnits) {
            warnings.push(
              `${def?.label ?? finalLayer.type} has ${actualUnits} units but target column "${head.targetColumn}" expects ${expectedUnits} (${head.taskType}) — training will throw a shape-mismatch error`,
            );
          }
          if (actualActivation && actualActivation !== expectedActivation) {
            warnings.push(
              `${def?.label ?? finalLayer.type} uses '${actualActivation}' activation but ${head.taskType} typically expects '${expectedActivation}'`,
            );
          }
        }
      }
    }

    if (errors.length === 0 && warnings.length === 0) {
      toast.success("Model is valid. All nodes are connected.");
    } else if (errors.length > 0) {
      toast.error(
        `Found ${errors.length} issue(s): ${errors.slice(0, 3).join("; ")}${errors.length > 3 ? "..." : ""}`,
      );
    } else {
      toast.warning(`${warnings.length} warning(s): ${warnings.slice(0, 2).join("; ")}${warnings.length > 2 ? "..." : ""}`);
    }
  }, [nodes, connections, sharedDataset]);

  // ─── Resource estimation (recalculated on graph changes) ──────────────────
  // `nodes` only changes on drag-END now (FlowCanvas absorbs every
  // intermediate drag frame in its own local state), so this no longer
  // re-walks the whole graph on every drag frame.
  const modelEstimate = useMemo<ModelEstimate | null>(() => {
    if (nodes.length === 0) return null;
    return estimateModelResources(nodes, connections);
  }, [nodes, connections]);

  const [showResourceWarning, setShowResourceWarning] = useState(false);

  // ─── Save / checkpoint settings ─────────────────────────────────────────
  const [modelName, setModelName] = useState("my-model");
  const [checkpointFrequency, setCheckpointFrequency] = useState(1);
  const [resumeEnabled, setResumeEnabled] = useState(false);
  const [showTrainingSettings, setShowTrainingSettings] = useState(false);
  const [epochs, setEpochs] = useState(10);
  const [batchSize, setBatchSize] = useState(32);
  const [shuffle, setShuffle] = useState(true);
  const [earlyStoppingEnabled, setEarlyStoppingEnabled] = useState(false);
  const [earlyStoppingPatience, setEarlyStoppingPatience] = useState(3);
  const codegenOptions = useMemo<GenerateTFJSCodeOptions>(
    () => ({
      modelName,
      checkpointFrequency,
      resume: resumeEnabled,
      epochs,
      batchSize,
      shuffle,
      earlyStopping: { enabled: earlyStoppingEnabled, patience: earlyStoppingPatience },
    }),
    [modelName, checkpointFrequency, resumeEnabled, epochs, batchSize, shuffle, earlyStoppingEnabled, earlyStoppingPatience],
  );

  const generateCurrentCode = useCallback(() => {
    if (runtimeTarget === "remote") {
      const generated = generatePythonModelCode(nodes, connections, sharedDataset, codegenOptions);
      return {
        code: generated.code,
        filename: generated.filename,
        requirements: generated.requirements,
        requirementsFilename: generated.requirementsFilename,
      };
    }
    return {
      code: generateTFJSCode(nodes, connections, sharedDataset, codegenOptions),
      filename: "generated_model.js" as const,
      requirements: null,
      requirementsFilename: null,
    };
  }, [codegenOptions, connections, nodes, runtimeTarget, sharedDataset]);

  const persistGraph = useCallback(() => {
    const project = getActiveProject();
    if (project?.active.modelGraphId && project.assets[project.active.modelGraphId]?.metadata.researchAuthority === 'code') return null;
    if (!project || nodes.length === 0) return null;
    const datasetId = project.active.datasetId;
    const vp = getViewport();
    const asset = upsertAsset({
      id: graphAssetId || project.active.modelGraphId,
      type: "modelGraph",
      name: modelName.trim() || "Untitled model graph",
      status: "ready",
      module: "modelBuilder",
      inputs: datasetId ? [datasetId] : [],
      metadata: {
        graph: {
          nodes,
          connections,
          viewport: { pan: { x: vp.x, y: vp.y }, zoom: vp.zoom, gridSnap },
          training: {
            modelName,
            checkpointFrequency,
            resume: resumeEnabled,
            epochs,
            batchSize,
            shuffle,
            earlyStoppingEnabled,
            earlyStoppingPatience,
          },
          datasetId,
        } satisfies PersistedModelGraph,
      },
    });
    if (asset) {
      if (asset.id !== graphAssetId) setGraphAssetId(asset.id);
      setActiveAsset("modelGraphId", asset.id);
    }
    return asset;
  }, [
    checkpointFrequency,
    connections,
    getViewport,
    graphAssetId,
    gridSnap,
    modelName,
    nodes,
    resumeEnabled,
    epochs,
    batchSize,
    shuffle,
    earlyStoppingEnabled,
    earlyStoppingPatience,
  ]);

  // Restore the snapshot on first opening this lazily mounted view, then follow
  // project changes. Publication can happen before Builder subscribes.
  useEffect(
    () => {
      const restore = (project: ReturnType<typeof getActiveProject>) => {
        const assetId = project?.active.modelGraphId;
        setResearchAuthority(!!assetId && project?.assets[assetId]?.metadata.researchAuthority === 'code');
        if (!assetId) {
          if (restoredGraphIdRef.current) {
            restoredGraphIdRef.current = null;
            setGraphAssetId(null);
            setNodes([]);
            setConnections([]);
          }
          return;
        }
        if (restoredGraphIdRef.current === assetId) return;
        const graph = project?.assets[assetId]?.metadata.graph as
          | Partial<PersistedModelGraph>
          | undefined;
        if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.connections)) return;
        restoredGraphIdRef.current = assetId;
        setGraphAssetId(assetId);
        setNodes(graph.nodes);
        setConnections(graph.connections);
        setViewport(
          {
            x: graph.viewport?.pan?.x ?? 0,
            y: graph.viewport?.pan?.y ?? 0,
            zoom: graph.viewport?.zoom ?? 1,
          },
          { duration: 0 },
        );
        setGridSnap(graph.viewport?.gridSnap ?? true);
        setModelName(graph.training?.modelName || "my-model");
        setCheckpointFrequency(graph.training?.checkpointFrequency || 1);
        setResumeEnabled(graph.training?.resume || false);
        setEpochs(graph.training?.epochs || 10);
        setBatchSize(graph.training?.batchSize || 32);
        setShuffle(graph.training?.shuffle ?? true);
        setEarlyStoppingEnabled(graph.training?.earlyStoppingEnabled || false);
        setEarlyStoppingPatience(graph.training?.earlyStoppingPatience || 3);
      };
      const unsubscribe = subscribeProject(restore);
      // Hydrate this view from the external project's existing snapshot.
      restore(getActiveProject());
      return unsubscribe;
    },
    [setViewport],
  );

  // Autosave graph changes as a first-class project asset. A short debounce
  // avoids turning a node drag into hundreds of manifest writes.
  useEffect(() => {
    if (nodes.length === 0) return;
    if (researchAuthority) return;
    const timer = window.setTimeout(() => persistGraph(), 350);
    return () => window.clearTimeout(timer);
  }, [persistGraph, researchAuthority]);

  // ─── Auto-generate code for the selected execution target ────────────────
  // Debounced: onGenerateCode bubbles up to Studio's top-level page state,
  // which re-renders the whole (always-mounted) view tree.
  useEffect(() => {
    if (nodes.length === 0) return;
    if (researchAuthority) return;
    const timer = window.setTimeout(() => {
      const generated = generateCurrentCode();
      onGenerateCode?.(generated.code, generated.filename);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [generateCurrentCode, nodes.length, onGenerateCode, researchAuthority]);

  // ─── Generate Code (manual trigger for toast feedback) ────────────────────
  const handleGenerateCode = useCallback(() => {
    if (researchAuthority) { toast.info('Edit the pinned model in Research Configuration or Code.'); return; }
    const generated = generateCurrentCode();
    const graphAsset = persistGraph();
    const project = getActiveProject();
    if (graphAsset && project) {
      const existingCodeAsset = Object.values(project.assets).find(
        (asset) =>
          asset.type === "generatedCode" && asset.metadata.modelGraphId === graphAsset.id,
      );
      upsertAsset({
        id: existingCodeAsset?.id,
        type: "generatedCode",
        name: `${modelName.trim() || "Model"} training code`,
        status: "ready",
        module: "code",
        inputs: [graphAsset.id, ...(project.active.datasetId ? [project.active.datasetId] : [])],
        metadata: {
          path: generated.filename,
          modelGraphId: graphAsset.id,
          datasetId: project.active.datasetId,
          generatedAt: Date.now(),
        },
      });
    }
    if (generated.requirements && generated.requirementsFilename) {
      applyFileChanges({ [generated.requirementsFilename]: generated.requirements });
    }
    onGenerateCode?.(generated.code, generated.filename);
    toast.success(
      runtimeTarget === "remote"
        ? "Python training code generated with remote requirements."
        : "TF.js training code generated for the browser.",
    );
  }, [generateCurrentCode, modelName, onGenerateCode, persistGraph, runtimeTarget, researchAuthority]);

  // ─── JSON Export ──────────────────────────────────────────
  const handleExportJSON = useCallback(() => {
    const json = JSON.stringify({ version: "1.0", nodes, connections }, null, 2);
    setJsonText(json);
    setJsonModalMode("export");
    navigator.clipboard
      .writeText(json)
      .then(() => toast.success("Model JSON copied to clipboard!"))
      .catch(() => {});
  }, [nodes, connections]);

  // ─── JSON Import ──────────────────────────────────────────
  const handleImportJSON = useCallback(
    (text: string) => {
      try {
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.connections)) {
          toast.error("Invalid model JSON: must have 'nodes' and 'connections' arrays.");
          return;
        }
        setNodes(parsed.nodes);
        setConnections(parsed.connections);
        setSelectedNodes(new Set());
        pushHistory(parsed.nodes, parsed.connections);
        setJsonModalMode(null);
        toast.success(
          `Loaded model: ${parsed.nodes.length} nodes, ${parsed.connections.length} connections`,
        );
      } catch {
        toast.error("Invalid JSON — could not parse. Check for syntax errors.");
      }
    },
    [pushHistory],
  );

  // ─── Keyboard shortcuts (undo/redo/duplicate — delete is RF's own deleteKeyCode) ──
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (researchAuthority) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "z" && !e.shiftKey) {
        undo();
        e.preventDefault();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "z" && e.shiftKey) {
        redo();
        e.preventDefault();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "d") {
        e.preventDefault();
        if (selectedNodes.size > 0 && !locked) {
          const newIds = new Set<string>();
          setNodes((prev) => {
            const dupes = prev
              .filter((n) => selectedNodes.has(n.id))
              .map((n) => {
                const id = nextId();
                newIds.add(id);
                return { ...n, id, x: n.x + 40, y: n.y + 40, config: { ...n.config } };
              });
            return [...prev, ...dupes];
          });
          setSelectedNodes(newIds);
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [selectedNodes, undo, redo, locked, researchAuthority]);

  // Deliberately reads canonical `nodes` (not FlowCanvas's local per-frame
  // state): the Properties Panel updating live on every drag frame isn't
  // worth re-rendering it (and the rest of this tree) that often — it now
  // updates once, on drag-end, same as everything else here.
  const selectedNode = nodes.find((n) => selectedNodes.has(n.id));

  const [paletteCollapsed, setPaletteCollapsed] = useState(false);
  const paletteApiRef = useRef<ImperativePanelHandle | null>(null);

  return (
    <div className="flex-1 flex overflow-hidden relative" ref={wrapperRef}>
      {researchAuthority && <div className="absolute top-0 left-0 right-0 z-30 bg-studio-panel border-b border-studio-border p-2 text-xs">Pinned Research architecture · source code is authoritative. Edit the model in Research Configuration or Code.</div>}
      <ResizablePanelGroup direction="horizontal" className="flex-1">
        <ResizablePanel
          id="palette"
          order={1}
          ref={paletteApiRef}
          defaultSize={16}
          minSize={10}
          maxSize={28}
          collapsible
          collapsedSize={0}
          onCollapse={() => setPaletteCollapsed(true)}
          onExpand={() => setPaletteCollapsed(false)}
        >
          <div className="h-full" inert={researchAuthority}>
            <LayerPalette onAddNode={addNode} templates={TEMPLATES} onLoadTemplate={loadTemplate} />
          </div>
        </ResizablePanel>
        <ResizableHandle withHandle />

        <ResizablePanel id="canvas" order={2} minSize={30}>
          <div className="h-full flex flex-col">
            {/* Toolbar */}
            <div className="min-h-10 border-b border-studio-border bg-studio-panel flex flex-wrap items-center justify-between gap-1 px-2 py-1 shrink-0">
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => paletteApiRef.current?.[paletteCollapsed ? "expand" : "collapse"]()}
                  title={paletteCollapsed ? "Show layer palette" : "Hide layer palette"}
                >
                  {paletteCollapsed ? (
                    <PanelLeftOpen className="h-3.5 w-3.5" />
                  ) : (
                    <PanelLeftClose className="h-3.5 w-3.5" />
                  )}
                </Button>
                <div className="w-px h-5 bg-studio-border mx-1" />
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={undo} title="Undo" disabled={researchAuthority}>
                  <Undo2 className="h-3.5 w-3.5" />
                </Button>
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={redo} title="Redo" disabled={researchAuthority}>
                  <Redo2 className="h-3.5 w-3.5" />
                </Button>
                <div className="w-px h-5 bg-studio-border mx-1" />
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => zoomOut()}
                  title="Zoom out"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </Button>
                <ZoomLabel />
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => zoomIn()}
                  title="Zoom in"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => fitView({ padding: 0.2, maxZoom: 1.5, duration: 200 })}
                  title="Fit to screen"
                >
                  <Maximize className="h-3.5 w-3.5" />
                </Button>
                <div className="w-px h-5 bg-studio-border mx-1" />
                <Button
                  variant="ghost"
                  size="icon"
                  className={`h-7 w-7 ${gridSnap ? "text-primary" : ""}`}
                  onClick={() => setGridSnap(!gridSnap)}
                  title="Toggle grid snap"
                >
                  <Grid3X3 className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className={`h-7 w-7 ${locked ? "text-destructive" : ""}`}
                  onClick={() => setLocked(!locked)}
                  title={locked ? "Unlock" : "Lock"}
                >
                  {locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={autoLayout}
                  title="Auto-layout"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className={`h-7 w-7 ${showMinimap ? "text-primary" : ""}`}
                  onClick={() => setShowMinimap((p) => !p)}
                  title="Toggle minimap"
                >
                  <MapIcon className="h-3.5 w-3.5" />
                </Button>
                <div className="w-px h-5 bg-studio-border mx-1" />
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs gap-1"
                  onClick={handleExportJSON}
                  title="Export model as JSON"
                >
                  <Download className="h-3 w-3" /> Export JSON
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs gap-1"
                  onClick={() => {
                    setJsonText("");
                    setJsonModalMode("import");
                  }}
                  title="Import model from JSON"
                  disabled={researchAuthority}
                >
                  <Upload className="h-3 w-3" /> Import JSON
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {sharedDataset && (
                  <Badge
                    variant="outline"
                    className="text-[10px] h-5 border-primary/30 text-primary gap-1 hidden lg:flex"
                  >
                    <Database className="h-2.5 w-2.5" />
                    {sharedDataset.name} · {sharedDataset.records?.length ?? "?"} rows
                  </Badge>
                )}
                {graphAssetId && (
                  <Badge
                    variant="outline"
                    className="text-[10px] h-5 border-emerald-500/30 text-emerald-400 hidden xl:flex"
                  >
                    Project graph saved
                  </Badge>
                )}
                <Tooltip delayDuration={300}>
                  <TooltipTrigger asChild>
                    <Input
                      value={modelName}
                      onChange={(e) => setModelName(e.target.value)}
                      placeholder="model name"
                      disabled={researchAuthority}
                      className="h-7 w-28 text-xs bg-studio-bg border-studio-border"
                    />
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="text-xs max-w-[220px]">
                    Name used when saving the trained model and checkpoints to disk
                  </TooltipContent>
                </Tooltip>
                <Select
                  value={String(checkpointFrequency)}
                  disabled={researchAuthority}
                  onValueChange={(v) => setCheckpointFrequency(Number(v))}
                >
                  <SelectTrigger className="h-7 w-[124px] text-xs bg-studio-bg border-studio-border">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">No checkpoints</SelectItem>
                    <SelectItem value="1">Every epoch</SelectItem>
                    <SelectItem value="5">Every 5 epochs</SelectItem>
                    <SelectItem value="10">Every 10 epochs</SelectItem>
                  </SelectContent>
                </Select>
                <Tooltip delayDuration={300}>
                  <TooltipTrigger asChild>
                    <Button
                      variant={resumeEnabled ? "default" : "ghost"}
                      size="sm"
                      className="h-7 text-xs gap-1"
                      onClick={() => setResumeEnabled((p) => !p)}
                      disabled={researchAuthority}
                    >
                      <RotateCcw className="h-3 w-3" /> Resume
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="text-xs max-w-[240px]">
                    Resume from the last checkpoint saved for this model name, if one exists.
                    Restores weights only — the optimizer always restarts fresh, so this is a
                    warm start, not a bit-exact resume.
                  </TooltipContent>
                </Tooltip>
                <Tooltip delayDuration={300}>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs gap-1"
                      onClick={() => setShowTrainingSettings(true)}
                      disabled={researchAuthority}
                    >
                      <Settings className="h-3 w-3" /> Training
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="text-xs max-w-[220px]">
                    Epochs, batch size, shuffle, and early stopping for generated training code
                  </TooltipContent>
                </Tooltip>
                <div className="w-px h-5 bg-studio-border mx-1" />
                {selectedNodes.size > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs gap-1 text-destructive"
                    onClick={() => removeNodes(selectedNodes)}
                  >
                    <Trash2 className="h-3 w-3" /> Delete
                  </Button>
                )}
                <Button variant="ghost" size="sm" className="h-7 text-xs gap-1" onClick={validate}>
                  <CheckCircle className="h-3 w-3" /> Validate
                </Button>
                <Button
                  size="sm"
                  className="h-7 text-xs gap-1 bg-primary text-primary-foreground"
                  onClick={handleGenerateCode}
                  disabled={researchAuthority}
                  title={researchAuthority ? "Edit this pinned model in Research Configuration or Code." : undefined}
                >
                  <Code className="h-3 w-3" /> Generate Code
                </Button>
                {!researchAuthority && getActiveProject()?.id && nodes.length > 0 && (
                  <AddToPipelineMenu
                    projectId={getActiveProject()!.id!}
                    what="this model graph"
                    label="Add to pipeline"
                    suggestedName={suggestedPipelineName(modelName.trim() || "Model")}
                    unavailable="Add some layers to the graph first."
                    step={() => {
                      // Saved as it is right now, so the pipeline trains what is on the canvas.
                      const asset = persistGraph();
                      return asset ? stepForAsset(getActiveProject()!.id!, "modelGraph", asset.id) : null;
                    }}
                  />
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs gap-1 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10"
                  onClick={() => {
                    if (modelEstimate && modelEstimate.warnings.length > 0) {
                      setShowResourceWarning(true);
                      return;
                    }
                    const generated = generateCurrentCode();
                    if (generated.requirements && generated.requirementsFilename) {
                      applyFileChanges({ [generated.requirementsFilename]: generated.requirements });
                    }
                    onGenerateCode?.(generated.code, generated.filename);
                    window.dispatchEvent(new CustomEvent("studio:runGeneratedCode", {
                      detail: { code: generated.code, filename: generated.filename },
                    }));
                    toast.success(
                      runtimeTarget === "remote"
                        ? "Training sent to the attached Python kernel."
                        : "Training started in the browser.",
                    );
                  }}
                  disabled={researchAuthority || nodes.length === 0 || remoteRuntimeUnavailable}
                  title={remoteRuntimeUnavailable ? `Jupyter kernel is ${remoteRuntimeStatus}. Wait until it is ready.` : undefined}
                >
                  <Play className="h-3 w-3" /> {runtimeTarget === "remote" ? "Train on Jupyter" : "Train in browser"}
                </Button>
                {modelEstimate && modelEstimate.totalParams > 0 && (
                  <Badge
                    variant="outline"
                    className={`text-[10px] h-5 ml-1 gap-1 ${
                      getResourceStatus(modelEstimate.estimatedVRAMBytes, 0) === "red"
                        ? "border-red-500/40 text-red-400"
                        : getResourceStatus(modelEstimate.estimatedVRAMBytes, 0) === "yellow"
                          ? "border-warning/40 text-warning"
                          : "border-success/40 text-success"
                    }`}
                  >
                    {formatNumber(modelEstimate.totalParams)} params · ~
                    {formatBytes(modelEstimate.estimatedVRAMBytes)}
                  </Badge>
                )}
                <Badge variant="outline" className="text-[10px] h-5 ml-1">
                  {nodes.length} nodes · {connections.length} edges
                </Badge>
              </div>
            </div>

            {/* Dataset input-shape hint banner */}
            {sharedDataset &&
              !nodes.some((n) => n.type === "input") &&
              !hintDismissed &&
              (() => {
                const isImageManifest =
                  sharedDataset.headers.includes("media_ref") &&
                  sharedDataset.headers.includes("sample_id");
                const firstRow = sharedDataset.records?.[0];
                // Excludes both PrepFlow's explicit target column(s) and, once a Schema Editor
                // ML schema exists, every column its saved roles marked as not a real feature
                // (id/timestamp/group/ignore/unresolved, in addition to target) — the same set
                // tfCodeGenerator.ts's own featureHeaders computation excludes. Without this, a
                // dataset with an mlSchema would suggest an Input shape larger than the real
                // feature count once training code excludes those columns, producing an actual
                // shape-mismatch error the moment the user trains — not just a cosmetic miss.
                const mlSchemaExcluded = new Set(nonFeatureColumnNames(sharedDataset.mlSchema));
                const prepFlowTargets = new Set(sharedDataset.modelMeta?.targetColumns ?? []);
                const excludedCount = sharedDataset.headers.filter(
                  (h) => mlSchemaExcluded.has(h) || prepFlowTargets.has(h),
                ).length;
                // Prefer the deterministic shape from a PrepFlow Image Resize step over guessing
                // from a row's raw (pre-resize) width/height.
                const suggestedShape = isImageManifest
                  ? sharedDataset.modelMeta?.imageShape ?? [Number(firstRow?.height) || 224, Number(firstRow?.width) || 224, 3]
                  : [Math.max(0, sharedDataset.headers.length - excludedCount)];
                const shapeStr = suggestedShape.join(", ");
                return (
                  <div className="shrink-0 flex items-center gap-3 px-4 py-2 border-b border-studio-border bg-primary/5 text-[11px]">
                    <div className="flex items-center gap-2 flex-1">
                      <Database className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span className="text-foreground">
                        <strong>{sharedDataset.name}</strong>{" "}
                        {isImageManifest ? (
                          <>is an image dataset ({sharedDataset.records?.length ?? "?"} images)</>
                        ) : (
                          <>
                            has <strong>{Math.max(0, sharedDataset.headers.length - excludedCount)} features</strong>
                          </>
                        )}
                        . Try adding an <strong>Input</strong> layer with shape{" "}
                        <code className="bg-muted px-1 rounded text-primary font-mono">
                          [{shapeStr}]
                        </code>
                        .
                      </span>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 text-[10px] text-primary hover:bg-primary/10 px-2 shrink-0"
                      onClick={() => {
                        addNode("input", undefined, undefined, { shape: shapeStr });
                        setHintDismissed(true);
                      }}
                    >
                      Add Input Layer
                    </Button>
                    <button
                      className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted shrink-0"
                      onClick={() => setHintDismissed(true)}
                    >
                      <X className="h-3 w-3 text-muted-foreground" />
                    </button>
                  </div>
                );
              })()}

            {/* Target-column hint banner — offers to create one Output "head" per target column.
               Prefers PrepFlow's own explicit marking (lib/dataHub/materialize.ts's modelMeta
               threading) when present; otherwise falls back to whatever the Schema Editor's saved
               ML roles marked "target" (lib/dataHub/schema/mlSchema.ts) — a real, disclosed
               follow-on to that editor's own "nothing downstream resolves against this yet" note.
               Two or more heads switch tfCodeGenerator.ts to a multi-output functional-API model
               (see that file's module doc comment). */}
            {sharedDataset &&
              !nodes.some((n) => n.type === "output") &&
              !outputHintDismissed &&
              (() => {
                const prepFlowTargets = sharedDataset.modelMeta?.targetColumns ?? [];
                const schemaEditorTargets = (sharedDataset.mlSchema?.roles ?? [])
                  .filter((r) => r.role === "target")
                  .map((r) => r.name);
                const targets = prepFlowTargets.length > 0 ? prepFlowTargets : schemaEditorTargets;
                if (targets.length === 0) return null;
                const source = prepFlowTargets.length > 0 ? "PrepFlow" : "The Schema Editor";
                return (
                  <div className="shrink-0 flex items-center gap-3 px-4 py-2 border-b border-studio-border bg-primary/5 text-[11px]">
                    <div className="flex items-center gap-2 flex-1">
                      <Database className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span className="text-foreground">
                        {source} marked{" "}
                        <strong>
                          {targets.length === 1 ? "a target column" : `${targets.length} target columns`}
                        </strong>
                        : <code className="bg-muted px-1 rounded text-primary font-mono">{targets.join(", ")}</code>.
                        Add an <strong>Output</strong> {targets.length === 1 ? "head" : "head for each"}?
                      </span>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 text-[10px] text-primary hover:bg-primary/10 px-2 shrink-0"
                      onClick={() => {
                        targets.forEach((column) => {
                          const taskType = inferTaskType(sharedDataset, column);
                          addNode("output", undefined, undefined, {
                            name: column,
                            targetColumn: column,
                            taskType,
                            lossFn: DEFAULT_LOSS_BY_TASK_TYPE[taskType],
                          });
                        });
                        setOutputHintDismissed(true);
                      }}
                    >
                      {targets.length === 1 ? "Add Output head" : `Add ${targets.length} Output heads`}
                    </Button>
                    <button
                      className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted shrink-0"
                      onClick={() => setOutputHintDismissed(true)}
                    >
                      <X className="h-3 w-3 text-muted-foreground" />
                    </button>
                  </div>
                );
              })()}

            <FlowCanvas
              nodes={nodes}
              connections={connections}
              selectedNodes={selectedNodes}
              setSelectedNodes={setSelectedNodes}
              sharedDataset={sharedDataset}
              locked={locked || researchAuthority}
              gridSnap={gridSnap}
              showMinimap={showMinimap}
              addNode={addNode}
              removeNodes={removeNodes}
              onCommitPosition={onCommitPosition}
              addConnection={addConnection}
              removeConnection={removeConnection}
            />
          </div>
        </ResizablePanel>

        {selectedNode && (
          <>
            <ResizableHandle withHandle />
            <ResizablePanel id="properties" order={3} defaultSize={20} minSize={14} maxSize={32}>
              <PropertiesPanel
                node={selectedNode}
                onUpdateConfig={updateNodeConfig}
                onDelete={removeNode}
                layerEstimate={modelEstimate?.perLayerParams.get(selectedNode.id) ?? null}
                sharedDataset={sharedDataset}
                otherOutputTargets={nodes
                  .filter((n) => n.type === "output" && n.id !== selectedNode.id)
                  .map((n) => String(n.config.targetColumn ?? ""))
                  .filter(Boolean)}
              />
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>

      {/* JSON Modal */}
      {jsonModalMode && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-studio-panel border border-studio-border rounded-xl shadow-2xl w-full max-w-2xl mx-4 flex flex-col max-h-[80vh]">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-studio-border shrink-0">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  {jsonModalMode === "export" ? "Export Model JSON" : "Import Model JSON"}
                </h3>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {jsonModalMode === "export"
                    ? "Copy this JSON to save or share your model architecture."
                    : "Paste valid model JSON to load a saved architecture."}
                </p>
              </div>
              <button
                onClick={() => setJsonModalMode(null)}
                className="h-7 w-7 flex items-center justify-center rounded hover:bg-muted transition-colors"
              >
                <X className="h-4 w-4 text-muted-foreground" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4">
              <textarea
                className="w-full h-72 bg-studio-bg border border-studio-border rounded-lg px-3 py-2.5 text-xs font-mono text-foreground outline-none focus:border-primary resize-none"
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
                readOnly={jsonModalMode === "export"}
                placeholder={
                  jsonModalMode === "import"
                    ? `Paste model JSON here...\n\n{\n  "version": "1.0",\n  "nodes": [...],\n  "connections": [...]\n}`
                    : ""
                }
                spellCheck={false}
              />
            </div>
            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-studio-border shrink-0">
              <Button
                variant="ghost"
                size="sm"
                className="h-8 text-xs"
                onClick={() => setJsonModalMode(null)}
              >
                Cancel
              </Button>
              {jsonModalMode === "export" ? (
                <Button
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => {
                    navigator.clipboard.writeText(jsonText);
                    toast.success("Copied!");
                  }}
                >
                  Copy to Clipboard
                </Button>
              ) : (
                <Button size="sm" className="h-8 text-xs" onClick={() => handleImportJSON(jsonText)}>
                  Load Model
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Pre-train resource warning dialog */}
      <Dialog open={showResourceWarning} onOpenChange={setShowResourceWarning}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-warning" />
              Resource Warning
            </DialogTitle>
            <DialogDescription>
              This model may require significant resources to train on the selected runtime.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            {modelEstimate && (
              <>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <span className="text-muted-foreground">Parameters:</span>
                  <span className="font-mono">{formatNumber(modelEstimate.totalParams)}</span>
                  <span className="text-muted-foreground">Est. VRAM:</span>
                  <span className="font-mono">{formatBytes(modelEstimate.estimatedVRAMBytes)}</span>
                </div>
                {modelEstimate.warnings.length > 0 && (
                  <div className="bg-warning/10 border border-warning/20 rounded-md p-2.5 space-y-1">
                    {modelEstimate.warnings.map((w, i) => (
                      <p key={i} className="text-[11px] text-warning">
                        ⚠ {w}
                      </p>
                    ))}
                  </div>
                )}
              </>
            )}
            <div className="text-[11px] text-muted-foreground space-y-1">
              <p>Suggestions to reduce resource usage:</p>
              <ul className="list-disc pl-4 space-y-0.5">
                <li>Reduce layer sizes (fewer units/filters)</li>
                <li>Use a smaller batch size</li>
                <li>Remove or simplify layers</li>
                <li>Use a simpler model architecture</li>
              </ul>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setShowResourceWarning(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="border-warning/30 text-warning hover:bg-warning/10"
              onClick={() => {
                setShowResourceWarning(false);
                const generated = generateCurrentCode();
                if (generated.requirements && generated.requirementsFilename) {
                  applyFileChanges({ [generated.requirementsFilename]: generated.requirements });
                }
                onGenerateCode?.(generated.code, generated.filename);
                window.dispatchEvent(new CustomEvent("studio:runGeneratedCode", {
                  detail: { code: generated.code, filename: generated.filename },
                }));
                toast.success(
                  runtimeTarget === "remote"
                    ? "Training sent to the attached Python kernel."
                    : "Training started in the browser.",
                );
              }}
              disabled={researchAuthority || remoteRuntimeUnavailable}
            >
              Run Anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showTrainingSettings} onOpenChange={setShowTrainingSettings}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Settings className="h-4 w-4" />
              Training Settings
            </DialogTitle>
            <DialogDescription>
              Applied to every model.fit() call in the generated training code.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="training-epochs" className="text-xs text-muted-foreground">Epochs</Label>
                <Input
                  id="training-epochs"
                  type="number"
                  min={1}
                  value={epochs}
                  onChange={(e) => setEpochs(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                  className="h-8 text-xs bg-studio-bg border-studio-border"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="training-batch-size" className="text-xs text-muted-foreground">Batch Size</Label>
                <Input
                  id="training-batch-size"
                  type="number"
                  min={1}
                  value={batchSize}
                  onChange={(e) => setBatchSize(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                  className="h-8 text-xs bg-studio-bg border-studio-border"
                />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <Label htmlFor="training-shuffle" className="text-xs">
                Shuffle training rows every epoch
              </Label>
              <Switch id="training-shuffle" checked={shuffle} onCheckedChange={setShuffle} />
            </div>
            <div className="flex items-center justify-between">
              <Label htmlFor="training-early-stopping" className="text-xs">
                Early stopping
              </Label>
              <Switch
                id="training-early-stopping"
                checked={earlyStoppingEnabled}
                onCheckedChange={setEarlyStoppingEnabled}
              />
            </div>
            {earlyStoppingEnabled && (
              <div className="space-y-1.5 pl-1">
                <Label htmlFor="training-patience" className="text-xs text-muted-foreground">
                  Patience (epochs with no improvement before stopping)
                </Label>
                <Input
                  id="training-patience"
                  type="number"
                  min={1}
                  value={earlyStoppingPatience}
                  onChange={(e) => setEarlyStoppingPatience(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                  className="h-8 text-xs bg-studio-bg border-studio-border w-24"
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button size="sm" onClick={() => setShowTrainingSettings(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
