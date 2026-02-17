import { useState, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import {
  Plus, ZoomIn, ZoomOut, Maximize, GripVertical,
  Settings2, Trash2
} from "lucide-react";

interface ModelNode {
  id: string;
  type: string;
  label: string;
  config: Record<string, string | number>;
}

const layerPalette = [
  { type: "input", label: "Input Layer", color: "bg-blue-500/20 border-blue-500/40 text-blue-400" },
  { type: "conv2d", label: "Conv2D", color: "bg-purple-500/20 border-purple-500/40 text-purple-400" },
  { type: "dense", label: "Dense", color: "bg-primary/20 border-primary/40 text-primary" },
  { type: "flatten", label: "Flatten", color: "bg-yellow-500/20 border-yellow-500/40 text-yellow-400" },
  { type: "output", label: "Output", color: "bg-red-500/20 border-red-500/40 text-red-400" },
  { type: "pool", label: "MaxPooling", color: "bg-cyan-500/20 border-cyan-500/40 text-cyan-400" },
  { type: "dropout", label: "Dropout", color: "bg-orange-500/20 border-orange-500/40 text-orange-400" },
  { type: "batchnorm", label: "BatchNorm", color: "bg-pink-500/20 border-pink-500/40 text-pink-400" },
];

const defaultConfigs: Record<string, Record<string, string | number>> = {
  input: { shape: "28x28x1", batch_size: 64 },
  conv2d: { filters: 32, kernel_size: 3, activation: "relu" },
  dense: { units: 128, activation: "relu" },
  flatten: {},
  output: { units: 10, activation: "softmax" },
  pool: { pool_size: 2 },
  dropout: { rate: 0.5 },
  batchnorm: { momentum: 0.99 },
};

const fieldConstraints: Record<string, { min: number; max: number }> = {
  units: { min: 1, max: 10000 },
  filters: { min: 1, max: 2048 },
  kernel_size: { min: 1, max: 11 },
  pool_size: { min: 1, max: 5 },
  batch_size: { min: 1, max: 1024 },
  momentum: { min: 0, max: 1 },
};

const getNodeColor = (type: string) => {
  const palette = layerPalette.find(l => l.type === type);
  return palette?.color || "bg-muted border-border text-foreground";
};

let idCounter = 9;

const initialNodes: ModelNode[] = [
  { id: "1", type: "input", label: "Input Layer", config: { shape: "28x28x1", batch_size: 64 } },
  { id: "2", type: "conv2d", label: "Conv2D", config: { filters: 32, kernel_size: 3, activation: "relu" } },
  { id: "3", type: "pool", label: "MaxPooling2D", config: { pool_size: 2 } },
  { id: "4", type: "conv2d", label: "Conv2D", config: { filters: 64, kernel_size: 3, activation: "relu" } },
  { id: "5", type: "flatten", label: "Flatten", config: {} },
  { id: "6", type: "dense", label: "Dense", config: { units: 128, activation: "relu" } },
  { id: "7", type: "dropout", label: "Dropout", config: { rate: 0.5 } },
  { id: "8", type: "output", label: "Output", config: { units: 10, activation: "softmax" } },
];

export function ModelBuilderView() {
  const [nodes, setNodes] = useState<ModelNode[]>(initialNodes);
  const [selectedId, setSelectedId] = useState<string>("2");
  const [zoom, setZoom] = useState(100);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const selectedNode = nodes.find(n => n.id === selectedId) || null;

  const addLayer = useCallback((type: string, atIndex?: number) => {
    const palette = layerPalette.find(l => l.type === type);
    if (!palette) return;
    const newNode: ModelNode = {
      id: String(idCounter++),
      type,
      label: palette.label,
      config: { ...defaultConfigs[type] },
    };
    setNodes(prev => {
      const idx = atIndex ?? (() => {
        for (let i = prev.length - 1; i >= 0; i--) {
          if (prev[i].type === "output") return i;
        }
        return prev.length;
      })();
      const copy = [...prev];
      copy.splice(idx, 0, newNode);
      return copy;
    });
    setSelectedId(newNode.id);
  }, []);

  const removeNode = useCallback((id: string) => {
    setNodes(prev => prev.filter(n => n.id !== id));
    setSelectedId(prev => prev === id ? "" : prev);
  }, []);

  const updateConfig = useCallback((id: string, key: string, value: string | number) => {
    setNodes(prev => prev.map(n =>
      n.id === id ? { ...n, config: { ...n.config, [key]: value } } : n
    ));
  }, []);

  const clampValue = (key: string, value: number): number => {
    const c = fieldConstraints[key];
    if (!c) return value;
    return Math.min(c.max, Math.max(c.min, value));
  };

  // Drag from palette
  const handlePaletteDragStart = (e: React.DragEvent, type: string) => {
    e.dataTransfer.setData("palette-type", type);
    e.dataTransfer.effectAllowed = "copy";
  };

  // Drag existing node for reorder
  const handleNodeDragStart = (e: React.DragEvent, nodeId: string) => {
    e.dataTransfer.setData("reorder-node", nodeId);
    e.dataTransfer.effectAllowed = "move";
    setDraggingNodeId(nodeId);
  };

  const handleCanvasDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = e.dataTransfer.types.includes("reorder-node") ? "move" : "copy";
    // Calculate drop index
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const y = (e.clientY - rect.top + (canvasRef.current?.parentElement?.scrollTop || 0)) / (zoom / 100);
    const idx = Math.round((y - 40) / (nodeHeight + gapY));
    setDragOverIndex(Math.max(0, Math.min(nodes.length, idx)));
  };

  const handleCanvasDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const paletteType = e.dataTransfer.getData("palette-type");
    const reorderNodeId = e.dataTransfer.getData("reorder-node");
    const dropIdx = dragOverIndex ?? nodes.length;

    if (paletteType) {
      addLayer(paletteType, dropIdx);
    } else if (reorderNodeId) {
      setNodes(prev => {
        const currentIdx = prev.findIndex(n => n.id === reorderNodeId);
        if (currentIdx === -1) return prev;
        const node = prev[currentIdx];
        const without = prev.filter(n => n.id !== reorderNodeId);
        const insertIdx = dropIdx > currentIdx ? dropIdx - 1 : dropIdx;
        without.splice(Math.min(insertIdx, without.length), 0, node);
        return without;
      });
    }
    setDragOverIndex(null);
    setDraggingNodeId(null);
  };

  const handleCanvasDragLeave = () => setDragOverIndex(null);

  const nodeWidth = 180;
  const nodeHeight = 50;
  const gapY = 24;
  const centerX = 400;

  return (
    <div className="flex-1 flex overflow-hidden">
      {/* Layer Palette */}
      <aside className="w-52 bg-studio-sidebar border-r border-studio-border flex flex-col">
        <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border">
          Layers
        </div>
        <ScrollArea className="flex-1 p-2">
          <p className="text-[10px] text-muted-foreground/60 px-1 mb-2">Drag to canvas or click +</p>
          <div className="space-y-1.5">
            {layerPalette.map((layer) => (
              <button
                key={layer.type}
                draggable
                onDragStart={(e) => handlePaletteDragStart(e, layer.type)}
                onClick={() => addLayer(layer.type)}
                className={`w-full flex items-center gap-2 px-3 py-2 rounded-md border text-xs font-medium transition-colors hover:opacity-80 cursor-grab active:cursor-grabbing ${layer.color}`}
              >
                <GripVertical className="h-3 w-3 opacity-50" />
                {layer.label}
                <Plus className="h-3 w-3 ml-auto opacity-50" />
              </button>
            ))}
          </div>
        </ScrollArea>
      </aside>

      {/* Canvas */}
      <div className="flex-1 flex flex-col">
        {/* Toolbar */}
        <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center justify-between px-3">
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setZoom(Math.max(50, zoom - 10))}>
              <ZoomOut className="h-4 w-4" />
            </Button>
            <span className="text-xs text-muted-foreground w-10 text-center">{zoom}%</span>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setZoom(Math.min(200, zoom + 10))}>
              <ZoomIn className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setZoom(100)}>
              <Maximize className="h-4 w-4" />
            </Button>
          </div>
          <Badge variant="outline" className="text-[10px] h-5">
            {nodes.length} layers
          </Badge>
        </div>

        {/* Canvas Area */}
        <div className="flex-1 relative overflow-auto bg-studio-bg">
          <div
            ref={canvasRef}
            className="relative"
            style={{
              transform: `scale(${zoom / 100})`,
              transformOrigin: "top center",
              minHeight: `${nodes.length * (nodeHeight + gapY) + 80}px`,
              minWidth: `${centerX + nodeWidth + 100}px`,
            }}
            onDragOver={handleCanvasDragOver}
            onDrop={handleCanvasDrop}
            onDragLeave={handleCanvasDragLeave}
          >
            {/* Connection lines */}
            <svg
              className="absolute inset-0 pointer-events-none"
              width="100%"
              height={nodes.length * (nodeHeight + gapY) + 80}
              style={{ overflow: "visible" }}
            >
              {nodes.slice(0, -1).map((node, i) => {
                const y1 = 40 + i * (nodeHeight + gapY) + nodeHeight;
                const y2 = 40 + (i + 1) * (nodeHeight + gapY);
                const cx = centerX + nodeWidth / 2;
                return (
                  <line
                    key={`line-${node.id}`}
                    x1={cx} y1={y1}
                    x2={cx} y2={y2}
                    stroke="hsl(var(--primary) / 0.3)"
                    strokeWidth="2"
                    strokeDasharray="6 4"
                  />
                );
              })}
            </svg>

            {/* Drop indicator */}
            {dragOverIndex !== null && (
              <div
                className="absolute h-1 rounded-full bg-primary shadow-[0_0_8px_hsl(var(--primary)/0.5)]"
                style={{
                  left: `${centerX - 10}px`,
                  top: `${40 + dragOverIndex * (nodeHeight + gapY) - gapY / 2 - 2}px`,
                  width: `${nodeWidth + 20}px`,
                }}
              />
            )}

            {/* Nodes */}
            {nodes.map((node, i) => {
              const x = centerX;
              const y = 40 + i * (nodeHeight + gapY);
              return (
                <div
                  key={node.id}
                  draggable
                  onDragStart={(e) => handleNodeDragStart(e, node.id)}
                  onDragEnd={() => { setDraggingNodeId(null); setDragOverIndex(null); }}
                  className={`absolute cursor-grab active:cursor-grabbing transition-all ${
                    selectedId === node.id ? "ring-2 ring-primary ring-offset-2 ring-offset-studio-bg" : ""
                  } ${draggingNodeId === node.id ? "opacity-40" : ""}`}
                  style={{ left: `${x}px`, top: `${y}px`, width: `${nodeWidth}px` }}
                  onClick={() => setSelectedId(node.id)}
                >
                  <div className={`rounded-lg border px-4 py-3 text-center ${getNodeColor(node.type)}`}>
                    <div className="text-xs font-semibold">{node.label}</div>
                    <div className="text-[10px] opacity-60 mt-0.5 truncate">
                      {Object.entries(node.config).slice(0, 2).map(([k, v]) => `${k}: ${v}`).join(", ")}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Mini-map */}
          <div className="absolute bottom-4 right-4 w-32 h-24 rounded border border-studio-border bg-studio-panel/80 backdrop-blur-sm overflow-hidden">
            <div className="relative w-full h-full p-1">
              {nodes.map((_, i) => (
                <div
                  key={i}
                  className="absolute w-4 h-1.5 rounded-sm bg-primary/40"
                  style={{
                    left: "50%",
                    transform: "translateX(-50%)",
                    top: `${(i / Math.max(nodes.length - 1, 1)) * 80 + 5}%`,
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Properties Panel */}
      {selectedNode && (
        <aside className="w-64 bg-studio-sidebar border-l border-studio-border flex flex-col">
          <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border flex items-center gap-1.5">
            <Settings2 className="h-3.5 w-3.5" /> Properties
          </div>
          <ScrollArea className="flex-1 p-3">
            <div className="space-y-4">
              <div>
                <label className="text-[11px] text-muted-foreground mb-1.5 block">Layer Type</label>
                <Badge className={`text-xs ${getNodeColor(selectedNode.type)}`}>
                  {selectedNode.label}
                </Badge>
              </div>

              {Object.entries(selectedNode.config).map(([key, value]) => {
                const constraint = fieldConstraints[key];
                const numVal = Number(value);
                const isOutOfRange = constraint && !isNaN(numVal) && (numVal < constraint.min || numVal > constraint.max);

                return (
                  <div key={key}>
                    <label className="text-[11px] text-muted-foreground mb-1.5 block capitalize">
                      {key.replace(/_/g, " ")}
                      {constraint && (
                        <span className="text-muted-foreground/50 ml-1">({constraint.min}–{constraint.max})</span>
                      )}
                    </label>
                    {key === "activation" ? (
                      <Select
                        value={String(value)}
                        onValueChange={(v) => updateConfig(selectedNode.id, key, v)}
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="relu">ReLU</SelectItem>
                          <SelectItem value="sigmoid">Sigmoid</SelectItem>
                          <SelectItem value="tanh">Tanh</SelectItem>
                          <SelectItem value="softmax">Softmax</SelectItem>
                        </SelectContent>
                      </Select>
                    ) : key === "rate" ? (
                      <div className="space-y-2">
                        <Slider
                          value={[Number(value) * 100]}
                          max={100}
                          step={5}
                          onValueChange={([v]) => updateConfig(selectedNode.id, key, v / 100)}
                        />
                        <span className="text-[10px] text-muted-foreground">{value}</span>
                      </div>
                    ) : constraint ? (
                      <>
                        <Input
                          type="number"
                          min={constraint.min}
                          max={constraint.max}
                          value={String(value)}
                          onChange={(e) => updateConfig(selectedNode.id, key, e.target.value === "" ? "" as any : Number(e.target.value))}
                          onBlur={() => {
                            const clamped = clampValue(key, Number(value) || constraint.min);
                            updateConfig(selectedNode.id, key, clamped);
                          }}
                          className={`h-8 text-xs bg-studio-bg border-studio-border ${isOutOfRange ? "border-destructive" : ""}`}
                        />
                        {isOutOfRange && (
                          <p className="text-[10px] text-destructive mt-1">
                            Must be {constraint.min}–{constraint.max}
                          </p>
                        )}
                      </>
                    ) : (
                      <Input
                        value={String(value)}
                        onChange={(e) => updateConfig(selectedNode.id, key, e.target.value)}
                        className="h-8 text-xs bg-studio-bg border-studio-border"
                      />
                    )}
                  </div>
                );
              })}

              <div className="pt-4 border-t border-studio-border">
                <Button
                  variant="destructive"
                  size="sm"
                  className="w-full text-xs gap-1.5"
                  onClick={() => removeNode(selectedNode.id)}
                >
                  <Trash2 className="h-3 w-3" /> Remove Layer
                </Button>
              </div>
            </div>
          </ScrollArea>
        </aside>
      )}
    </div>
  );
}
