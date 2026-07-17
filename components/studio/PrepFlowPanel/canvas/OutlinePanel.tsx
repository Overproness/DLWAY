"use client";
import type { ReactNode } from "react";
import { CheckCircle2, XCircle, AlertTriangle, Circle, Trash2, FileText, HardDriveDownload } from "lucide-react";
import { ScrollArea } from "../../../ui/scroll-area";
import { Switch } from "../../../ui/switch";
import { usePrepFlowStore } from "../../../../lib/ml/preprocessing/prepFlowStore";
import { getTransform } from "../../../../lib/ml/preprocessing/registry";
import { topologicalSort } from "../../../../lib/ml/preprocessing/graph/graphUtils";
import { CATEGORY_COLORS } from "../categoryColors";

interface OutlinePanelProps {
  onOpenNodeConfig: (nodeId: string) => void;
}

const STATUS_ICON: Record<string, ReactNode> = {
  not_configured: <Circle className="h-3 w-3 flex-shrink-0 text-destructive" />,
  configured: <AlertTriangle className="h-3 w-3 flex-shrink-0 text-warning" />,
  executed: <CheckCircle2 className="h-3 w-3 flex-shrink-0 text-success" />,
  error: <XCircle className="h-3 w-3 flex-shrink-0 text-destructive" />,
};

/**
 * "Applied Steps", re-scoped for the graph canvas (PLAN §5 + the explicit ask to keep an Applied
 * Steps list users can delete from): a READ-ONLY outline mirroring the canvas graph in
 * topological order (sources → steps → outputs). Clicking a row selects + centers that node on
 * the canvas (PrepFlowCanvas.tsx reacts to selectedNodeId) and opens its config panel for step
 * nodes. It never *adds* anything — that's the palette's job now, not this list's.
 */
export function OutlinePanel({ onOpenNodeConfig }: OutlinePanelProps) {
  const graph = usePrepFlowStore((s) => s.graph);
  const selectedNodeId = usePrepFlowStore((s) => s.selectedNodeId);
  const setSelectedNode = usePrepFlowStore((s) => s.setSelectedNode);
  const removeNode = usePrepFlowStore((s) => s.removeNode);
  const updateNodeData = usePrepFlowStore((s) => s.updateNodeData);

  let ordered = graph?.nodes ?? [];
  try {
    if (graph) ordered = topologicalSort(graph.nodes, graph.edges);
  } catch {
    // cycle shouldn't be reachable via the UI's connection rules — fall back to insertion order
  }

  return (
    <aside className="flex w-72 flex-shrink-0 flex-col overflow-hidden border-l border-studio-border bg-studio-sidebar">
      <div className="flex items-center justify-between border-b border-studio-border px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Applied Steps{ordered.length ? ` (${ordered.length})` : ""}
        </span>
      </div>
      <ScrollArea className="min-w-0 flex-1 p-2">
        {ordered.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground">
            <p>No nodes yet.</p>
            <p className="mt-1 text-xs">Attach a dataset or drag a node from the palette.</p>
          </div>
        ) : (
          ordered.map((node) => {
            const isSelected = node.id === selectedNodeId;
            if (node.data.kind === "source") {
              return (
                <button
                  key={node.id}
                  onClick={() => setSelectedNode(node.id)}
                  className={`mb-1 flex w-full min-w-0 items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left ${isSelected ? "border-primary" : "border-studio-border"}`}
                >
                  <FileText className="h-3 w-3 flex-shrink-0 text-sky-600" />
                  <span className="min-w-0 flex-1 truncate text-xs" title={node.data.datasetName}>{node.data.datasetName}</span>
                  <span className="flex-shrink-0 text-[9px] uppercase text-sky-700">Source</span>
                </button>
              );
            }
            if (node.data.kind === "output") {
              return (
                <div key={node.id} className={`mb-1 flex min-w-0 items-center gap-1.5 rounded-lg border px-2 py-1.5 ${isSelected ? "border-primary" : "border-studio-border"}`}>
                  <HardDriveDownload className="h-3 w-3 flex-shrink-0 text-emerald-600" />
                  <span className="min-w-0 flex-1 truncate text-xs" title={node.data.name}>{node.data.name}</span>
                  <button onClick={() => removeNode(node.id)} className="flex-shrink-0 text-muted-foreground hover:text-destructive">
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            }
            const transform = getTransform(node.data.transformId);
            if (!transform) return null;
            const colorClass = CATEGORY_COLORS[transform.category] ?? "bg-gray-100 text-gray-800";
            return (
              <div
                key={node.id}
                className={`mb-1 min-w-0 rounded-lg border px-2 py-1.5 ${isSelected ? "border-primary" : "border-studio-border"} ${!node.data.enabled ? "opacity-50" : ""}`}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  {STATUS_ICON[node.data.status]}
                  <button
                    onClick={() => { setSelectedNode(node.id); onOpenNodeConfig(node.id); }}
                    className="min-w-0 flex-1 truncate text-left text-xs font-medium"
                    title={node.data.label ?? transform.name}
                  >
                    {node.data.label ?? transform.name}
                  </button>
                  <Switch
                    checked={node.data.enabled}
                    onCheckedChange={(v) => updateNodeData(node.id, { enabled: v })}
                    className="scale-75 flex-shrink-0"
                  />
                  <button onClick={() => removeNode(node.id)} className="flex-shrink-0 text-muted-foreground hover:text-destructive">
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
                <span className={`mt-1 inline-block rounded px-1.5 py-0.5 text-[9px] font-medium ${colorClass}`}>{transform.category}</span>
              </div>
            );
          })
        )}
      </ScrollArea>
    </aside>
  );
}
