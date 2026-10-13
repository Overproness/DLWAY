"use client";
import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Trash2, Settings2 } from "lucide-react";
import { Switch } from "../../../ui/switch";
import { usePrepFlowStore } from "../../../../lib/ml/preprocessing/prepFlowStore";
import { getTransform } from "../../../../lib/ml/preprocessing/registry";
import { CATEGORY_COLORS } from "../categoryColors";
import type { StepNodeData } from "../../../../lib/ml/preprocessing/graph/types";

const STATUS_STYLES: Record<StepNodeData["status"], string> = {
  not_configured: "bg-destructive",
  configured: "bg-warning",
  executed: "bg-success",
  error: "bg-destructive animate-pulse",
};

const STATUS_LABELS: Record<StepNodeData["status"], string> = {
  not_configured: "Not configured",
  configured: "Configured",
  executed: "Executed",
  error: "Error",
};

const UNION_MAX_PORTS = 6;

interface StepNodeProps extends NodeProps {
  data: StepNodeData;
}

export const StepNode = memo(function StepNode({ id, data, selected }: StepNodeProps) {
  const removeNode = usePrepFlowStore((s) => s.removeNode);
  const updateNodeData = usePrepFlowStore((s) => s.updateNodeData);
  // Selects a derived primitive (count), not the edges array itself — this node only re-renders
  // when ITS OWN connection count changes, not on every edge added/removed anywhere on the
  // canvas (a raw `s.graph?.edges ?? []` selector both risks the classic Zustand
  // getSnapshot-must-be-cached infinite loop on the `?? []` fallback and re-renders every node
  // on every graph edit).
  const connectedCount = usePrepFlowStore((s) => s.graph?.edges.filter((e) => e.target === id).length ?? 0);
  // Primitive string, not an array — safe inside a Zustand selector (see connectedCount above)
  // and lets each input Handle show a clear "connected" state instead of looking identical to an
  // unconnected one, which was making successful connections easy to mistake for failed ones.
  const connectedHandleIds = usePrepFlowStore(
    (s) => s.graph?.edges.filter((e) => e.target === id).map((e) => e.targetHandle ?? "").join("|") ?? "",
  );
  const transform = getTransform(data.transformId);
  if (!transform) return null;

  const colorClass = CATEGORY_COLORS[transform.category] ?? "bg-gray-100 text-gray-800";

  // Input ports: 1 for ordinary transforms; join gets fixed "left"/"right" ports; other
  // multiInput transforms (union) get as many ports as are connected + one free slot, capped —
  // React Flow needs ports declared up front, so truly unlimited fan-in isn't supported here.
  const inputHandles: { id: string; label?: string; top: string }[] = transform.multiInput
    ? data.transformId === "join"
      ? [{ id: "left", label: "L", top: "35%" }, { id: "right", label: "R", top: "65%" }]
      : Array.from({ length: Math.min(connectedCount + 1, UNION_MAX_PORTS) }, (_, i) => ({
          id: String(i),
          top: `${((i + 1) / (Math.min(connectedCount + 1, UNION_MAX_PORTS) + 1)) * 100}%`,
        }))
    : [{ id: "input", top: "50%" }];

  return (
    <div
      className={`group w-[190px] rounded-lg border-2 bg-studio-panel shadow-sm ${selected ? "border-primary" : "border-studio-border"} ${!data.enabled ? "opacity-50" : ""}`}
    >
      {inputHandles.map((h) => {
        const isConnected = connectedHandleIds.split("|").includes(h.id);
        return (
          <Handle
            key={h.id}
            type="target"
            position={Position.Left}
            id={h.id}
            style={{ top: h.top, width: 12, height: 12, borderWidth: 2 }}
            className={isConnected ? "!border-success !bg-success" : "!border-slate-400 !bg-slate-200 dark:!bg-slate-600"}
          >
            {h.label && <span className="pointer-events-none absolute -left-3 -top-1.5 text-[8px] text-muted-foreground">{h.label}</span>}
          </Handle>
        );
      })}

      <div className="flex items-center gap-1.5 border-b border-studio-border px-2 py-1.5">
        <span className={`h-2 w-2 flex-shrink-0 rounded-full ${STATUS_STYLES[data.status]}`} title={data.errorMessage ?? STATUS_LABELS[data.status]} />
        <span className="min-w-0 flex-1 truncate text-xs font-semibold" title={data.label ?? transform.name}>
          {data.label ?? transform.name}
        </span>
        <div className="hidden flex-shrink-0 items-center gap-1 group-hover:flex">
          <Switch checked={data.enabled} onCheckedChange={(v) => updateNodeData(id, { enabled: v })} className="scale-75" />
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); removeNode(id); }}
            className="text-muted-foreground hover:text-destructive"
            title="Delete node"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
      <div className="flex items-center gap-1 px-2 py-1.5">
        <span className={`rounded px-1.5 py-0.5 text-[9px] font-medium ${colorClass}`}>{transform.category}</span>
        {data.status === "not_configured" && (
          <span className="flex items-center gap-0.5 text-[9px] text-muted-foreground">
            <Settings2 className="h-2.5 w-2.5" /> double-click to configure
          </span>
        )}
      </div>

      <Handle type="source" position={Position.Right} id="output" style={{ width: 12, height: 12, borderWidth: 2 }} className="!border-slate-400 !bg-slate-500" />
    </div>
  );
});
