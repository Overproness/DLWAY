// React Flow node type for the model builder — one generic card component for
// every layer type, driven entirely by layerRegistry.ts's LayerDef metadata
// (same design as the previous hand-rolled version; only the drag/port
// plumbing moved to React Flow's Handle/NodeProps).

import { memo, useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { getLayerDef } from "./layerRegistry";
import { getLayerIcon } from "./layerIcons";
import { Database } from "lucide-react";
import type { SharedDataset } from "./BuilderCanvas";

export interface BuilderNodeFlowData extends Record<string, unknown> {
  nodeType: string;
  config: Record<string, string | number>;
  // Only populated for "input"-type nodes, to back the dataset-preview
  // hover tooltip below — keeps the reference out of every other node's
  // data so a dataset change only invalidates the Input node(s).
  sharedDataset?: SharedDataset | null;
}

interface BuilderNodeProps extends NodeProps {
  data: BuilderNodeFlowData;
}

const NODE_W = 180;

export const BuilderNode = memo(function BuilderNode({
  data,
  selected,
}: BuilderNodeProps) {
  const [hovered, setHovered] = useState(false);
  const def = getLayerDef(data.nodeType);
  if (!def) return null;

  const inputCount = def.inputs;
  const outputCount = def.outputs;

  const configSummary = def.fields
    .slice(0, 2)
    .map((f) => `${f.label}: ${data.config[f.key] ?? f.default}`)
    .join(" · ");
  const Icon = getLayerIcon(def.type);

  return (
    <div
      className="group relative"
      style={{ width: NODE_W }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {Array.from({ length: inputCount }).map((_, i) => (
        <Handle
          key={`in-${i}`}
          type="target"
          position={Position.Top}
          id={String(i)}
          style={{
            left: `${((i + 1) / (inputCount + 1)) * 100}%`,
            width: 14,
            height: 14,
            borderWidth: 2,
          }}
          className="!border-primary/70 !bg-studio-panel transition-transform hover:!scale-125"
        />
      ))}

      <div
        className={`rounded-xl border-2 cursor-grab active:cursor-grabbing transition-all duration-150 ${def.color} ${
          selected
            ? "ring-2 ring-primary ring-offset-2 ring-offset-studio-bg shadow-[0_0_20px_hsl(var(--primary)/0.3)] scale-[1.02]"
            : "shadow-md hover:shadow-[0_4px_20px_hsl(var(--foreground)/0.15)]"
        }`}
        style={{ minHeight: 64 }}
      >
        <div className="px-3 py-2 flex flex-col justify-center">
          <div className="flex items-center gap-1.5">
            <Icon className="h-3.5 w-3.5 opacity-70 shrink-0" />
            <span className="text-xs font-semibold truncate">{def.label}</span>
          </div>
          {configSummary && (
            <div className="text-[9px] opacity-50 mt-0.5 truncate leading-tight">
              {configSummary}
            </div>
          )}
        </div>
      </div>

      {Array.from({ length: outputCount }).map((_, i) => (
        <Handle
          key={`out-${i}`}
          type="source"
          position={Position.Bottom}
          id={String(i)}
          style={{
            left: `${((i + 1) / (outputCount + 1)) * 100}%`,
            width: 14,
            height: 14,
            borderWidth: 2,
          }}
          className="!border-primary !bg-primary/20 transition-transform hover:!scale-125"
        />
      ))}

      {/* Data preview tooltip on Input node hover */}
      {hovered && data.sharedDataset && (
        <div
          className="nodrag absolute z-50 bg-popover border border-studio-border rounded-lg shadow-xl p-3 pointer-events-none"
          style={{ left: NODE_W + 10, top: -10, width: 320, maxHeight: 220 }}
        >
          <div className="flex items-center gap-1.5 mb-2">
            <Database className="h-3 w-3 text-primary" />
            <span className="text-xs font-semibold text-foreground">
              {data.sharedDataset.name}
            </span>
            {data.sharedDataset.records && (
              <span className="text-[10px] text-muted-foreground ml-auto">
                {data.sharedDataset.records.length} rows ×{" "}
                {data.sharedDataset.headers.length} cols
              </span>
            )}
          </div>
          <div
            className="overflow-x-auto rounded border border-studio-border/50"
            style={{ maxHeight: 140 }}
          >
            <table className="w-full text-[9px] font-mono" style={{ minWidth: "max-content" }}>
              <thead>
                <tr className="bg-muted/30">
                  {data.sharedDataset.headers.slice(0, 6).map((h) => (
                    <th
                      key={h}
                      className="px-1.5 py-0.5 text-left text-muted-foreground whitespace-nowrap border-r border-studio-border/30 last:border-r-0"
                    >
                      {h}
                    </th>
                  ))}
                  {data.sharedDataset.headers.length > 6 && (
                    <th className="px-1.5 py-0.5 text-muted-foreground/50">
                      +{data.sharedDataset.headers.length - 6}
                    </th>
                  )}
                </tr>
              </thead>
              {data.sharedDataset.records && (
                <tbody>
                  {data.sharedDataset.records.slice(0, 3).map((row, i) => (
                    <tr key={i} className="border-t border-studio-border/20">
                      {data.sharedDataset!.headers.slice(0, 6).map((h) => (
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
            Input shape: [{data.sharedDataset.headers.length}]
          </div>
        </div>
      )}
    </div>
  );
});
