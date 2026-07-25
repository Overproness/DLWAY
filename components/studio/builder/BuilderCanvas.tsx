// Core types and main canvas component for N8N-style model builder

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { getLayerDef, getDefaultConfig } from "./layerRegistry";
import { BuilderNode } from "./BuilderNode";
import { ConnectionLine } from "./ConnectionLine";
import { LayerPalette } from "./LayerPalette";
import { PropertiesPanel } from "./PropertiesPanel";
import { generateTFJSCode } from "./tfCodeGenerator";
import {
  estimateModelResources,
  formatNumber,
  formatBytes,
  getResourceStatus,
  type ModelEstimate,
} from "./resourceEstimator";
import { TEMPLATES, instantiateTemplate } from "./templates";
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
} from "lucide-react";
import { toast } from "sonner";
import {
  getActiveProject,
  setActiveAsset,
  subscribeProject,
  upsertAsset,
} from "@/lib/project-store";

// ─── Minimap ──────────────────────────────────────────────────────────────────
const MINI_W = 200;
const MINI_H = 140;

// Category → hex color mapping for minimap SVG rects (SVG fill needs an actual
// color value, not a Tailwind class). Kept in sync with layerRegistry.ts's
// `catColor` category palette so the minimap and the node/palette chips agree
// on which hue represents which category, instead of two independent guesses.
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

function getMinimapColor(type: string): string {
  const category = getLayerDef(type)?.category;
  return (category && MINIMAP_CATEGORY_COLORS[category]) || MINIMAP_DEFAULT_COLOR;
}

interface MinimapProps {
  nodes: BuilderNodeData[];
  connections: Connection[];
  pan: { x: number; y: number };
  zoom: number;
  canvasSize: { w: number; h: number };
  setPan: (p: { x: number; y: number }) => void;
}

function BuilderMinimap({
  nodes,
  connections,
  pan,
  zoom,
  canvasSize,
  setPan,
}: MinimapProps) {
  const padding = 80;
  const nodeW = 180;
  const nodeH = 64;

  const allX = nodes.flatMap((n) => [n.x, n.x + nodeW]);
  const allY = nodes.flatMap((n) => [n.y, n.y + nodeH]);
  const minX = (allX.length ? Math.min(...allX) : 0) - padding;
  const maxX = (allX.length ? Math.max(...allX) : 800) + padding;
  const minY = (allY.length ? Math.min(...allY) : 0) - padding;
  const maxY = (allY.length ? Math.max(...allY) : 600) + padding;
  const worldW = maxX - minX || 800;
  const worldH = maxY - minY || 600;

  const scaleX = MINI_W / worldW;
  const scaleY = MINI_H / worldH;

  // Viewport rect in minimap coords
  const vpX = Math.max(0, (-pan.x / zoom - minX) * scaleX);
  const vpY = Math.max(0, (-pan.y / zoom - minY) * scaleY);
  const vpW = Math.min(MINI_W, (canvasSize.w / zoom) * scaleX);
  const vpH = Math.min(MINI_H, (canvasSize.h / zoom) * scaleY);

  // Drag state for viewport rect
  const isDraggingVP = useRef(false);
  const hasDragged = useRef(false);
  const dragStartClient = useRef({ x: 0, y: 0 });
  const dragStartPan = useRef({ x: 0, y: 0 });

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    // Suppress click-to-center if we just finished a drag
    if (hasDragged.current) {
      hasDragged.current = false;
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const worldX = mx / scaleX + minX;
    const worldY = my / scaleY + minY;
    setPan({
      x: canvasSize.w / 2 - worldX * zoom,
      y: canvasSize.h / 2 - worldY * zoom,
    });
  };

  const handleVPMouseDown = (e: React.MouseEvent<SVGRectElement>) => {
    e.stopPropagation();
    isDraggingVP.current = true;
    hasDragged.current = false;
    dragStartClient.current = { x: e.clientX, y: e.clientY };
    dragStartPan.current = { x: pan.x, y: pan.y };
  };

  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!isDraggingVP.current) return;
    const dx = e.clientX - dragStartClient.current.x;
    const dy = e.clientY - dragStartClient.current.y;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) hasDragged.current = true;
    // dx minimap px → world px = dx / scaleX → pan delta = -(dx / scaleX) * zoom
    setPan({
      x: dragStartPan.current.x - (dx / scaleX) * zoom,
      y: dragStartPan.current.y - (dy / scaleY) * zoom,
    });
  };

  const handleSvgMouseUp = () => {
    isDraggingVP.current = false;
  };

  return (
    <div
      className="absolute bottom-4 right-4 z-20 rounded-lg border border-studio-border shadow-xl overflow-hidden"
      style={{
        background: "hsl(var(--studio-panel) / 0.95)",
        backdropFilter: "blur(8px)",
      }}
    >
      <div className="flex items-center justify-between px-2 py-1 border-b border-studio-border">
        <span className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
          Minimap
        </span>
        <span className="text-[9px] text-muted-foreground/50">
          {nodes.length} nodes
        </span>
      </div>
      <svg
        width={MINI_W}
        height={MINI_H}
        className="cursor-crosshair block"
        onClick={handleSvgClick}
        onMouseMove={handleSvgMouseMove}
        onMouseUp={handleSvgMouseUp}
        onMouseLeave={handleSvgMouseUp}
        style={{ display: "block" }}
      >
        {/* Connection lines */}
        {connections.map((conn) => {
          const fromNode = nodes.find((n) => n.id === conn.fromNode);
          const toNode = nodes.find((n) => n.id === conn.toNode);
          if (!fromNode || !toNode) return null;
          const x1 = (fromNode.x + nodeW / 2 - minX) * scaleX;
          const y1 = (fromNode.y + nodeH - minY) * scaleY;
          const x2 = (toNode.x + nodeW / 2 - minX) * scaleX;
          const y2 = (toNode.y - minY) * scaleY;
          return (
            <line
              key={conn.id}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="hsl(var(--primary))"
              strokeWidth="0.8"
              opacity="0.5"
            />
          );
        })}
        {/* Node rects */}
        {nodes.map((node) => {
          const x = (node.x - minX) * scaleX;
          const y = (node.y - minY) * scaleY;
          const w = Math.max(nodeW * scaleX, 4);
          const h = Math.max(nodeH * scaleY, 3);
          return (
            <rect
              key={node.id}
              x={x}
              y={y}
              width={w}
              height={h}
              rx="1"
              fill={getMinimapColor(node.type)}
              opacity="0.85"
            />
          );
        })}
        {/* Viewport indicator — draggable */}
        <rect
          x={vpX}
          y={vpY}
          width={vpW}
          height={vpH}
          fill="hsl(var(--primary))"
          fillOpacity="0.07"
          stroke="hsl(var(--primary))"
          strokeWidth="1.5"
          strokeOpacity="0.8"
          rx="1"
          style={{ cursor: isDraggingVP.current ? "grabbing" : "grab" }}
          onMouseDown={handleVPMouseDown}
        />
      </svg>
    </div>
  );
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
  };
  datasetId?: string;
}

interface DragState {
  type: "node" | "connection" | "pan";
  nodeId?: string;
  startX: number;
  startY: number;
  origX?: number;
  origY?: number;
  fromNode?: string;
  fromPort?: number;
}

let _nodeId = 1000;
function nextId() {
  return `node_${_nodeId++}_${Date.now()}`;
}

interface BuilderCanvasProps {
  onGenerateCode?: (code: string) => void;
  sharedDataset?: {
    name: string;
    headers: string[];
    rows: (string | number)[][];
    records: Record<string, string | number>[];
    queryBacked?: boolean;
    databaseToken?: string;
    serverDatasetId?: string;
  } | null;
}

export function BuilderCanvas({
  onGenerateCode,
  sharedDataset,
}: BuilderCanvasProps) {
  const [hoveredInputNode, setHoveredInputNode] = useState<string | null>(null);
  const [nodes, setNodes] = useState<BuilderNodeData[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [selectedNodes, setSelectedNodes] = useState<Set<string>>(new Set());
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [gridSnap, setGridSnap] = useState(true);
  const [locked, setLocked] = useState(false);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [pendingConnection, setPendingConnection] = useState<{
    fromNode: string;
    fromPort: number;
    mouseX: number;
    mouseY: number;
  } | null>(null);
  const [history, setHistory] = useState<
    { nodes: BuilderNodeData[]; connections: Connection[] }[]
  >([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  // JSON import/export modal state
  const [jsonModalMode, setJsonModalMode] = useState<
    "export" | "import" | null
  >(null);
  const [jsonText, setJsonText] = useState("");
  // Minimap state
  const [showMinimap, setShowMinimap] = useState(true);
  const [canvasSize, setCanvasSize] = useState({ w: 800, h: 600 });
  const [graphAssetId, setGraphAssetId] = useState<string | null>(null);
  const restoredGraphIdRef = useRef<string | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // ─── Track canvas size via ResizeObserver ─────────────────
  useEffect(() => {
    if (!canvasRef.current) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setCanvasSize({
          w: entry.contentRect.width,
          h: entry.contentRect.height,
        });
      }
    });
    observer.observe(canvasRef.current);
    return () => observer.disconnect();
  }, []);

  const snap = (v: number) => (gridSnap ? Math.round(v / 20) * 20 : v);

  // ─── History ──────────────────────────────────────────────
  const pushHistory = useCallback(
    (n: BuilderNodeData[], c: Connection[]) => {
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIdx + 1);
        return [
          ...sliced,
          {
            // structuredClone is the engine-native deep clone (no
            // serialize-to-text-then-reparse round trip) — BuilderNodeData/
            // Connection are plain id/number/string data, so it's a safe
            // drop-in for the JSON.parse(JSON.stringify(...)) this replaced.
            nodes: structuredClone(n),
            connections: structuredClone(c),
          },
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

  useEffect(() => {
    setHintDismissed(false);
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
      const newNode: BuilderNodeData = {
        id: nextId(),
        type,
        x: snap(x ?? 400 - pan.x / zoom),
        y: snap(y ?? 300 - pan.y / zoom),
        config,
      };
      setNodes((prev) => {
        const n = [...prev, newNode];
        pushHistory(n, connections);
        return n;
      });
      setSelectedNodes(new Set([newNode.id]));
    },
    [locked, pan, zoom, gridSnap, connections, pushHistory],
  );

  const removeNodes = useCallback(
    (ids: Set<string>) => {
      if (locked) return;
      setNodes((prev) => {
        const n = prev.filter((n) => !ids.has(n.id));
        const c = connections.filter(
          (c) => !ids.has(c.fromNode) && !ids.has(c.toNode),
        );
        setConnections(c);
        pushHistory(n, c);
        return n;
      });
      setSelectedNodes(new Set());
    },
    [locked, connections, pushHistory],
  );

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

  const updateNodePosition = useCallback(
    (id: string, x: number, y: number) => {
      setNodes((prev) =>
        prev.map((n) => (n.id === id ? { ...n, x: snap(x), y: snap(y) } : n)),
      );
    },
    [gridSnap],
  );

  // ─── Connections ──────────────────────────────────────────
  const addConnection = useCallback(
    (fromNode: string, fromPort: number, toNode: string, toPort: number) => {
      if (fromNode === toNode) return;
      // Don't duplicate
      if (
        connections.some((c) => c.fromNode === fromNode && c.toNode === toNode)
      )
        return;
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

  // ─── Port positions ──────────────────────────────────────
  const getPortPos = useCallback(
    (nodeId: string, port: number, isOutput: boolean) => {
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) return { x: 0, y: 0 };
      const def = getLayerDef(node.type);
      const portCount = isOutput ? def?.outputs || 1 : def?.inputs || 1;
      const nodeW = 180;
      const nodeH = 60;
      const spacing = nodeW / (portCount + 1);
      return {
        x: node.x + spacing * (port + 1),
        y: isOutput ? node.y + nodeH : node.y,
      };
    },
    [nodes],
  );

  // ─── Mouse handlers for canvas ────────────────────────────
  const screenToCanvas = useCallback(
    (clientX: number, clientY: number) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan, zoom],
  );

  const handleCanvasMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.button === 1 || (e.button === 0 && e.altKey)) {
        // Pan
        setDragState({
          type: "pan",
          startX: e.clientX - pan.x,
          startY: e.clientY - pan.y,
        });
        e.preventDefault();
      } else if (e.button === 0 && e.target === canvasRef.current) {
        // Deselect
        setSelectedNodes(new Set());
      }
    },
    [pan],
  );

  const handleCanvasMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (dragState?.type === "pan") {
        setPan({
          x: e.clientX - dragState.startX,
          y: e.clientY - dragState.startY,
        });
      } else if (dragState?.type === "node" && dragState.nodeId && !locked) {
        const dx = (e.clientX - dragState.startX) / zoom;
        const dy = (e.clientY - dragState.startY) / zoom;
        updateNodePosition(
          dragState.nodeId,
          (dragState.origX || 0) + dx,
          (dragState.origY || 0) + dy,
        );
      }
      if (pendingConnection) {
        const pos = screenToCanvas(e.clientX, e.clientY);
        setPendingConnection((prev) =>
          prev ? { ...prev, mouseX: pos.x, mouseY: pos.y } : null,
        );
      }
    },
    [
      dragState,
      locked,
      zoom,
      updateNodePosition,
      pendingConnection,
      screenToCanvas,
    ],
  );

  // ─── Snap-to-port helper ──────────────────────────────────────────────────
  const findNearestInputPort = useCallback(
    (canvasX: number, canvasY: number, radius = 40) => {
      const NODE_W = 180;
      const NODE_H = 64;
      let best: { nodeId: string; portIdx: number; dist: number } | null = null;
      for (const node of nodes) {
        const def = getLayerDef(node.type);
        if (!def || def.inputs === 0) continue;
        const inputCount = def.inputs;
        for (let i = 0; i < inputCount; i++) {
          const spacing = NODE_W / (inputCount + 1);
          const portX = node.x + spacing * (i + 1);
          const portY = node.y;
          const dist = Math.hypot(canvasX - portX, canvasY - portY);
          if (dist < radius && (!best || dist < best.dist)) {
            best = { nodeId: node.id, portIdx: i, dist };
          }
        }
      }
      return best;
    },
    [nodes],
  );

  // ─── Snap-to-port helper for output ports ─────────────────────────────────
  const findNearestOutputPort = useCallback(
    (canvasX: number, canvasY: number, radius = 40) => {
      const NODE_W = 180;
      const NODE_H = 64;
      let best: { nodeId: string; portIdx: number; dist: number } | null = null;
      for (const node of nodes) {
        const def = getLayerDef(node.type);
        if (!def || def.outputs === 0) continue;
        const outputCount = def.outputs;
        for (let i = 0; i < outputCount; i++) {
          const spacing = NODE_W / (outputCount + 1);
          const portX = node.x + spacing * (i + 1);
          const portY = node.y + NODE_H;
          const dist = Math.hypot(canvasX - portX, canvasY - portY);
          if (dist < radius && (!best || dist < best.dist)) {
            best = { nodeId: node.id, portIdx: i, dist };
          }
        }
      }
      return best;
    },
    [nodes],
  );

  const handleCanvasMouseUp = useCallback(
    (e: React.MouseEvent) => {
      if (dragState?.type === "node") {
        pushHistory(nodes, connections);
      }
      setDragState(null);

      // Snap-to-port: if dragging a connection and released on canvas, find nearest input port
      if (pendingConnection) {
        const pos = screenToCanvas(e.clientX, e.clientY);
        const nearest = findNearestInputPort(pos.x, pos.y, 50);
        if (nearest && nearest.nodeId !== pendingConnection.fromNode) {
          addConnection(
            pendingConnection.fromNode,
            pendingConnection.fromPort,
            nearest.nodeId,
            nearest.portIdx,
          );
        }
        setPendingConnection(null);
      }
    },
    [
      dragState,
      nodes,
      connections,
      pushHistory,
      pendingConnection,
      screenToCanvas,
      findNearestInputPort,
      addConnection,
    ],
  );

  // ─── Node drag ────────────────────────────────────────────
  const handleNodeMouseDown = useCallback(
    (e: React.MouseEvent, nodeId: string) => {
      if (locked) return;
      e.stopPropagation();
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) return;

      if (e.shiftKey) {
        setSelectedNodes((prev) => {
          const next = new Set(prev);
          next.has(nodeId) ? next.delete(nodeId) : next.add(nodeId);
          return next;
        });
      } else if (!selectedNodes.has(nodeId)) {
        setSelectedNodes(new Set([nodeId]));
      }

      setDragState({
        type: "node",
        nodeId,
        startX: e.clientX,
        startY: e.clientY,
        origX: node.x,
        origY: node.y,
      });
    },
    [locked, nodes, selectedNodes],
  );

  // ─── Port connection drag ─────────────────────────────────
  const handlePortMouseDown = useCallback(
    (
      e: React.MouseEvent,
      nodeId: string,
      portIdx: number,
      isOutput: boolean,
    ) => {
      if (!isOutput) return; // Only drag FROM output ports
      e.stopPropagation();
      const pos = screenToCanvas(e.clientX, e.clientY);
      setPendingConnection({
        fromNode: nodeId,
        fromPort: portIdx,
        mouseX: pos.x,
        mouseY: pos.y,
      });
    },
    [screenToCanvas],
  );

  const handlePortMouseUp = useCallback(
    (nodeId: string, portIdx: number, isOutput: boolean) => {
      if (!pendingConnection || isOutput) return;
      addConnection(
        pendingConnection.fromNode,
        pendingConnection.fromPort,
        nodeId,
        portIdx,
      );
      setPendingConnection(null);
    },
    [pendingConnection, addConnection],
  );

  // Cancel pending connection only when mouse released OUTSIDE the canvas
  useEffect(() => {
    const handleUp = (e: MouseEvent) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      if (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      ) {
        setPendingConnection(null);
      }
    };
    window.addEventListener("mouseup", handleUp);
    return () => window.removeEventListener("mouseup", handleUp);
  }, []);

  // ─── Keyboard shortcuts ────────────────────────────────────
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Delete" || e.key === "Backspace") {
        if (
          selectedNodes.size > 0 &&
          !(
            e.target instanceof HTMLInputElement ||
            e.target instanceof HTMLTextAreaElement
          )
        ) {
          removeNodes(selectedNodes);
        }
      }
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
        // Duplicate selected
        if (selectedNodes.size > 0 && !locked) {
          const newIds = new Set<string>();
          setNodes((prev) => {
            const dupes = prev
              .filter((n) => selectedNodes.has(n.id))
              .map((n) => {
                const id = nextId();
                newIds.add(id);
                return {
                  ...n,
                  id,
                  x: n.x + 40,
                  y: n.y + 40,
                  config: { ...n.config },
                };
              });
            return [...prev, ...dupes];
          });
          setSelectedNodes(newIds);
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [selectedNodes, removeNodes, undo, redo, locked]);

  // ─── Zoom ─────────────────────────────────────────────────
  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.05 : 0.05;
      setZoom((prev) => Math.min(3, Math.max(0.2, prev + delta)));
    } else {
      setPan((prev) => ({ x: prev.x - e.deltaX, y: prev.y - e.deltaY }));
    }
  }, []);

  // ─── Drop from palette ────────────────────────────────────
  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const type = e.dataTransfer.getData("layer-type");
      if (!type || locked) return;
      const pos = screenToCanvas(e.clientX, e.clientY);
      addNode(type, pos.x - 90, pos.y - 30);
    },
    [addNode, locked, screenToCanvas],
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }, []);

  // ─── Template loading ─────────────────────────────────────
  const loadTemplate = useCallback(
    (templateIdx: number) => {
      const template = TEMPLATES[templateIdx];
      if (!template) return;
      const { nodes: tNodes, connections: tConns } =
        instantiateTemplate(template);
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
    // Simple top-to-bottom layout
    const sorted = [...nodes];
    // Try topological order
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
    const queue = sorted
      .filter((n) => (inDeg.get(n.id) || 0) === 0)
      .map((n) => n.id);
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
    // Position nodes
    const _nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const positioned = new Map<string, { x: number; y: number }>();
    let row = 0;
    const colTracker = new Map<number, number>();

    for (const id of order) {
      // Find row: max row of parents + 1
      const parents = connections
        .filter((c) => c.toNode === id)
        .map((c) => c.fromNode);
      const parentRows = parents.map((p) => {
        const pp = positioned.get(p);
        return pp ? Math.floor(pp.y / 120) : -1;
      });
      const r = parentRows.length > 0 ? Math.max(...parentRows) + 1 : row;
      const col = colTracker.get(r) || 0;
      colTracker.set(r, col + 1);
      positioned.set(id, { x: 300 + col * 240, y: 60 + r * 120 });
    }

    // Also position any nodes not in topo order
    for (const n of nodes) {
      if (!positioned.has(n.id)) {
        positioned.set(n.id, { x: n.x, y: n.y });
      }
    }

    setNodes((prev) =>
      prev.map((n) => {
        const p = positioned.get(n.id);
        return p ? { ...n, x: p.x, y: p.y } : n;
      }),
    );
    pushHistory(nodes, connections);
  }, [nodes, connections, pushHistory]);

  // ─── Fit to screen ────────────────────────────────────────
  const fitToScreen = useCallback(() => {
    if (nodes.length === 0) return;
    const minX = Math.min(...nodes.map((n) => n.x));
    const maxX = Math.max(...nodes.map((n) => n.x + 180));
    const minY = Math.min(...nodes.map((n) => n.y));
    const maxY = Math.max(...nodes.map((n) => n.y + 60));
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const w = maxX - minX + 100;
    const h = maxY - minY + 100;
    const z = Math.min(rect.width / w, rect.height / h, 1.5);
    setZoom(z);
    setPan({
      x: (rect.width - w * z) / 2 - minX * z + 50 * z,
      y: (rect.height - h * z) / 2 - minY * z + 50 * z,
    });
  }, [nodes]);

  // ─── Validate ─────────────────────────────────────────────
  const validate = useCallback(() => {
    const errors: string[] = [];
    const inputNodes = nodes.filter((n) => n.type === "input");
    if (inputNodes.length === 0) errors.push("No Input node found");

    // Check for unconnected ports
    for (const node of nodes) {
      const def = getLayerDef(node.type);
      if (!def) continue;
      if (def.inputs > 0) {
        const incoming = connections.filter((c) => c.toNode === node.id);
        if (incoming.length === 0) {
          errors.push(
            `${def.label} (${node.id.slice(-6)}) has no input connection`,
          );
        }
      }
    }

    if (errors.length === 0) {
      toast.success("✓ Model is valid! All nodes are connected.");
    } else {
      toast.error(
        `Found ${errors.length} issue(s): ${errors.slice(0, 3).join("; ")}${errors.length > 3 ? "..." : ""}`,
      );
    }
  }, [nodes, connections]);

  // ─── Resource estimation (recalculated on graph changes) ─────────────────
  const modelEstimate = useMemo<ModelEstimate | null>(() => {
    if (nodes.length === 0) return null;
    return estimateModelResources(nodes, connections);
  }, [nodes, connections]);

  // Pre-train warning dialog state
  const [showResourceWarning, setShowResourceWarning] = useState(false);

  // ─── Save / checkpoint settings ────────────────────────────────────────────
  // Saved models/checkpoints always write into the open project's models/ and
  // checkpoints/ folders (resolved in CodeEditor.tsx) — there's no IndexedDB
  // fallback, so training without a project folder open simply can't persist.
  const [modelName, setModelName] = useState("my-model");
  const [checkpointFrequency, setCheckpointFrequency] = useState(1);
  const [resumeEnabled, setResumeEnabled] = useState(false);
  const codegenOptions = useMemo(
    () => ({ modelName, checkpointFrequency, resume: resumeEnabled }),
    [modelName, checkpointFrequency, resumeEnabled],
  );

  const persistGraph = useCallback(() => {
    const project = getActiveProject();
    if (!project || nodes.length === 0) return null;
    const datasetId = project.active.datasetId;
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
          viewport: { pan, zoom, gridSnap },
          training: {
            modelName,
            checkpointFrequency,
            resume: resumeEnabled,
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
    graphAssetId,
    gridSnap,
    modelName,
    nodes,
    pan,
    resumeEnabled,
    zoom,
  ]);

  // Restore the active graph whenever the active Studio project changes.
  useEffect(
    () =>
      subscribeProject((project) => {
        const assetId = project?.active.modelGraphId;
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
        if (
          !graph ||
          !Array.isArray(graph.nodes) ||
          !Array.isArray(graph.connections)
        ) {
          return;
        }
        restoredGraphIdRef.current = assetId;
        setGraphAssetId(assetId);
        setNodes(graph.nodes);
        setConnections(graph.connections);
        setPan(graph.viewport?.pan || { x: 0, y: 0 });
        setZoom(graph.viewport?.zoom || 1);
        setGridSnap(graph.viewport?.gridSnap ?? true);
        setModelName(graph.training?.modelName || "my-model");
        setCheckpointFrequency(graph.training?.checkpointFrequency || 1);
        setResumeEnabled(graph.training?.resume || false);
      }),
    [],
  );

  // Autosave graph changes as a first-class project asset. A short debounce
  // avoids turning a node drag into hundreds of manifest writes.
  useEffect(() => {
    if (nodes.length === 0) return;
    const timer = window.setTimeout(() => persistGraph(), 350);
    return () => window.clearTimeout(timer);
  }, [persistGraph]);

  // ─── Auto-generate TF.js code whenever nodes/connections change ──────────
  useEffect(() => {
    if (nodes.length === 0) return;
    const code = generateTFJSCode(
      nodes,
      connections,
      sharedDataset,
      codegenOptions,
    );
    onGenerateCode?.(code);
  }, [nodes, connections, sharedDataset, codegenOptions, onGenerateCode]);

  // ─── Generate Code (manual trigger for toast feedback) ────────────────────
  const handleGenerateCode = useCallback(() => {
    const code = generateTFJSCode(
      nodes,
      connections,
      sharedDataset,
      codegenOptions,
    );
    const graphAsset = persistGraph();
    const project = getActiveProject();
    if (graphAsset && project) {
      const existingCodeAsset = Object.values(project.assets).find(
        (asset) =>
          asset.type === "generatedCode" &&
          asset.metadata.modelGraphId === graphAsset.id,
      );
      upsertAsset({
        id: existingCodeAsset?.id,
        type: "generatedCode",
        name: `${modelName.trim() || "Model"} training code`,
        status: "ready",
        module: "code",
        inputs: [
          graphAsset.id,
          ...(project.active.datasetId ? [project.active.datasetId] : []),
        ],
        metadata: {
          path: "generated_model.js",
          modelGraphId: graphAsset.id,
          datasetId: project.active.datasetId,
          generatedAt: Date.now(),
        },
      });
    }
    onGenerateCode?.(code);
    toast.success(
      "TF.js code generated! Check generated_model.js in the Code Editor.",
    );
  }, [
    codegenOptions,
    connections,
    modelName,
    nodes,
    onGenerateCode,
    persistGraph,
    sharedDataset,
  ]);
  // ─── JSON Export ──────────────────────────────────────────
  const handleExportJSON = useCallback(() => {
    const json = JSON.stringify(
      { version: "1.0", nodes, connections },
      null,
      2,
    );
    setJsonText(json);
    setJsonModalMode("export");
    navigator.clipboard
      .writeText(json)
      .then(() => {
        toast.success("Model JSON copied to clipboard!");
      })
      .catch(() => {});
  }, [nodes, connections]);

  // ─── JSON Import ──────────────────────────────────────────
  const handleImportJSON = useCallback(
    (text: string) => {
      try {
        const parsed = JSON.parse(text);
        if (
          !Array.isArray(parsed.nodes) ||
          !Array.isArray(parsed.connections)
        ) {
          toast.error(
            "Invalid model JSON: must have 'nodes' and 'connections' arrays.",
          );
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

  const selectedNode = nodes.find((n) => selectedNodes.has(n.id));

  return (
    <div className="flex-1 flex overflow-hidden relative">
      {/* Layer Palette */}
      <LayerPalette
        onAddNode={addNode}
        templates={TEMPLATES}
        onLoadTemplate={loadTemplate}
      />

      {/* Canvas + Toolbar */}
      <div className="flex-1 flex flex-col">
        {/* Toolbar */}
        <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center justify-between px-2 gap-1 shrink-0">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={undo}
              title="Undo"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={redo}
              title="Redo"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </Button>
            <div className="w-px h-5 bg-studio-border mx-1" />
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => setZoom((z) => Math.max(0.2, z - 0.1))}
              title="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </Button>
            <span className="text-[10px] text-muted-foreground w-10 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => setZoom((z) => Math.min(3, z + 0.1))}
              title="Zoom in"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={fitToScreen}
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
              {locked ? (
                <Lock className="h-3.5 w-3.5" />
              ) : (
                <Unlock className="h-3.5 w-3.5" />
              )}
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
            >
              <Upload className="h-3 w-3" /> Import JSON
            </Button>
          </div>
          <div className="flex items-center gap-1">
            {/* Dataset badge from Data Hub */}
            {sharedDataset && (
              <Badge
                variant="outline"
                className="text-[10px] h-5 border-primary/30 text-primary gap-1 hidden lg:flex"
              >
                <Database className="h-2.5 w-2.5" />
                {sharedDataset.name} · {sharedDataset.records?.length ?? "?"}{" "}
                rows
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
            {/* Save / checkpoint controls — name used when writing models/checkpoints to disk */}
            <Tooltip delayDuration={300}>
              <TooltipTrigger asChild>
                <Input
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  placeholder="model name"
                  className="h-7 w-28 text-xs bg-studio-bg border-studio-border"
                />
              </TooltipTrigger>
              <TooltipContent side="bottom" className="text-xs max-w-[220px]">
                Name used when saving the trained model and checkpoints to disk
              </TooltipContent>
            </Tooltip>
            <Select
              value={String(checkpointFrequency)}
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
                >
                  <RotateCcw className="h-3 w-3" /> Resume
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="text-xs max-w-[240px]">
                Resume from the last checkpoint saved for this model name, if
                one exists. Restores weights only — the optimizer always
                restarts fresh, so this is a warm start, not a bit-exact resume.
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
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs gap-1"
              onClick={validate}
            >
              <CheckCircle className="h-3 w-3" /> Validate
            </Button>
            <Button
              size="sm"
              className="h-7 text-xs gap-1 bg-primary text-primary-foreground"
              onClick={handleGenerateCode}
            >
              <Code className="h-3 w-3" /> Generate Code
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10"
              onClick={() => {
                // Pre-train resource check
                if (modelEstimate && modelEstimate.warnings.length > 0) {
                  setShowResourceWarning(true);
                  return;
                }
                const code = generateTFJSCode(
                  nodes,
                  connections,
                  sharedDataset,
                  codegenOptions,
                );
                onGenerateCode?.(code);
                window.dispatchEvent(new CustomEvent("studio:runCode"));
                toast.success("Training started — check terminal for output");
              }}
              disabled={nodes.length === 0}
            >
              <Play className="h-3 w-3" /> Train
            </Button>
            {/* Resource estimate summary */}
            {modelEstimate && modelEstimate.totalParams > 0 && (
              <Badge
                variant="outline"
                className={`text-[10px] h-5 ml-1 gap-1 ${
                  getResourceStatus(modelEstimate.estimatedVRAMBytes, 0) ===
                  "red"
                    ? "border-red-500/40 text-red-400"
                    : getResourceStatus(modelEstimate.estimatedVRAMBytes, 0) ===
                        "yellow"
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
            // Image-manifest datasets (from folder/media imports — see DataHub.tsx's
            // buildMediaManifestRow) carry sample_id/media_ref/width/height columns rather than
            // flat numeric features; suggest an [H, W, 3] input shape from the first row's actual
            // image dimensions instead of a meaningless "N manifest columns" flat shape.
            const isImageManifest =
              sharedDataset.headers.includes("media_ref") &&
              sharedDataset.headers.includes("sample_id");
            const firstRow = sharedDataset.records?.[0];
            const suggestedShape = isImageManifest
              ? [Number(firstRow?.height) || 224, Number(firstRow?.width) || 224, 3]
              : [sharedDataset.headers.length];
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
                        has <strong>{sharedDataset.headers.length} features</strong>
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

        {/* Canvas */}
        <div
          ref={canvasRef}
          className="flex-1 relative overflow-hidden cursor-crosshair select-none"
          style={{ background: "hsl(var(--studio-bg))" }}
          onMouseDown={handleCanvasMouseDown}
          onMouseMove={handleCanvasMouseMove}
          onMouseUp={handleCanvasMouseUp}
          onWheel={handleWheel}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
        >
          {/* Grid dots */}
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none"
            style={{ opacity: 0.3 }}
          >
            <defs>
              <pattern
                id="grid"
                width={20 * zoom}
                height={20 * zoom}
                patternUnits="userSpaceOnUse"
                x={pan.x % (20 * zoom)}
                y={pan.y % (20 * zoom)}
              >
                <circle
                  cx="1"
                  cy="1"
                  r="1"
                  fill="hsl(var(--muted-foreground))"
                  opacity="0.3"
                />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#grid)" />
          </svg>

          {/* Transform container */}
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: "0 0",
              position: "absolute",
              top: 0,
              left: 0,
            }}
          >
            {/* SVG connections */}
            <svg
              ref={svgRef}
              className="absolute pointer-events-none"
              style={{
                overflow: "visible",
                width: 1,
                height: 1,
                top: 0,
                left: 0,
              }}
            >
              {connections.map((conn) => {
                const from = getPortPos(conn.fromNode, conn.fromPort, true);
                const to = getPortPos(conn.toNode, conn.toPort, false);
                return (
                  <ConnectionLine
                    key={conn.id}
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                    onClick={() => removeConnection(conn.id)}
                    selected={false}
                  />
                );
              })}
              {/* Pending connection line */}
              {pendingConnection &&
                (() => {
                  const from = getPortPos(
                    pendingConnection.fromNode,
                    pendingConnection.fromPort,
                    true,
                  );
                  return (
                    <ConnectionLine
                      x1={from.x}
                      y1={from.y}
                      x2={pendingConnection.mouseX}
                      y2={pendingConnection.mouseY}
                      pending
                    />
                  );
                })()}
            </svg>

            {/* Nodes */}
            {nodes.map((node) => (
              <div
                key={node.id}
                className="relative"
                onMouseEnter={() => {
                  if (node.type === "input") setHoveredInputNode(node.id);
                }}
                onMouseLeave={() => setHoveredInputNode(null)}
              >
                <BuilderNode
                  node={node}
                  selected={selectedNodes.has(node.id)}
                  isPendingConnection={!!pendingConnection}
                  onMouseDown={(e) => handleNodeMouseDown(e, node.id)}
                  onPortMouseDown={(portIdx, isOutput) =>
                    (e: React.MouseEvent) =>
                      handlePortMouseDown(e, node.id, portIdx, isOutput)
                    }
                  onPortMouseUp={(portIdx, isOutput) =>
                    handlePortMouseUp(node.id, portIdx, isOutput)
                  }
                />
                {/* Data preview tooltip on Input node hover */}
                {hoveredInputNode === node.id &&
                  node.type === "input" &&
                  sharedDataset && (
                    <div
                      className="absolute z-50 bg-popover border border-studio-border rounded-lg shadow-xl p-3 pointer-events-none"
                      style={{
                        left: 190,
                        top: -10,
                        width: 320,
                        maxHeight: 220,
                      }}
                    >
                      <div className="flex items-center gap-1.5 mb-2">
                        <Database className="h-3 w-3 text-primary" />
                        <span className="text-xs font-semibold text-foreground">
                          {sharedDataset.name}
                        </span>
                        {sharedDataset?.records && (
                          <span className="text-[10px] text-muted-foreground ml-auto">
                            {sharedDataset.records.length} rows ×{" "}
                            {sharedDataset.headers.length} cols
                          </span>
                        )}
                      </div>
                      <div
                        className="overflow-x-auto rounded border border-studio-border/50"
                        style={{ maxHeight: 140 }}
                      >
                        <table
                          className="w-full text-[9px] font-mono"
                          style={{ minWidth: "max-content" }}
                        >
                          <thead>
                            <tr className="bg-muted/30">
                              {sharedDataset.headers.slice(0, 6).map((h) => (
                                <th
                                  key={h}
                                  className="px-1.5 py-0.5 text-left text-muted-foreground whitespace-nowrap border-r border-studio-border/30 last:border-r-0"
                                >
                                  {h}
                                </th>
                              ))}
                              {sharedDataset.headers.length > 6 && (
                                <th className="px-1.5 py-0.5 text-muted-foreground/50">
                                  +{sharedDataset.headers.length - 6}
                                </th>
                              )}
                            </tr>
                          </thead>
                          {sharedDataset?.records && (
                          <tbody>
                            {sharedDataset.records.slice(0, 3).map((row, i) => (
                              <tr
                                key={i}
                                className="border-t border-studio-border/20"
                              >
                                {sharedDataset.headers.slice(0, 6).map((h) => (
                                  <td
                                    key={h}
                                    className="px-1.5 py-0.5 text-muted-foreground/70 whitespace-nowrap max-w-[60px] truncate border-r border-studio-border/20 last:border-r-0"
                                  >
                                    {String(row[h] ?? "")}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                          )}
                        </table>
                      </div>
                      <div className="mt-1.5 text-[9px] text-muted-foreground/60">
                        Input shape: [{sharedDataset.headers.length}]
                      </div>
                    </div>
                  )}
              </div>
            ))}
          </div>

          {/* Minimap overlay */}
          {showMinimap && nodes.length > 0 && (
            <BuilderMinimap
              nodes={nodes}
              connections={connections}
              pan={pan}
              zoom={zoom}
              canvasSize={canvasSize}
              setPan={setPan}
            />
          )}

          {/* Empty state */}
          {nodes.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="text-center text-muted-foreground/50">
                <p className="text-lg font-semibold">
                  Drag layers from the palette
                </p>
                <p className="text-sm mt-1">
                  or load a template · Import JSON · Export JSON
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Properties Panel */}
      {selectedNode && (
        <PropertiesPanel
          node={selectedNode}
          onUpdateConfig={(key, value) =>
            updateNodeConfig(selectedNode.id, key, value)
          }
          onDelete={() => removeNodes(new Set([selectedNode.id]))}
          layerEstimate={
            modelEstimate?.perLayerParams.get(selectedNode.id) ?? null
          }
        />
      )}

      {/* JSON Modal */}
      {jsonModalMode && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-studio-panel border border-studio-border rounded-xl shadow-2xl w-full max-w-2xl mx-4 flex flex-col max-h-[80vh]">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-studio-border shrink-0">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  {jsonModalMode === "export"
                    ? "Export Model JSON"
                    : "Import Model JSON"}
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
                <Button
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => handleImportJSON(jsonText)}
                >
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
              This model may require significant resources to train in the
              browser.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            {modelEstimate && (
              <>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <span className="text-muted-foreground">Parameters:</span>
                  <span className="font-mono">
                    {formatNumber(modelEstimate.totalParams)}
                  </span>
                  <span className="text-muted-foreground">Est. VRAM:</span>
                  <span className="font-mono">
                    {formatBytes(modelEstimate.estimatedVRAMBytes)}
                  </span>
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
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowResourceWarning(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="border-warning/30 text-warning hover:bg-warning/10"
              onClick={() => {
                setShowResourceWarning(false);
                const code = generateTFJSCode(
                  nodes,
                  connections,
                  sharedDataset,
                  codegenOptions,
                );
                onGenerateCode?.(code);
                window.dispatchEvent(new CustomEvent("studio:runCode"));
                toast.success("Training started — check terminal for output");
              }}
            >
              Run Anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
