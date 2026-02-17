// Individual node component with input/output ports

import { memo } from "react";
import { getLayerDef } from "./layerRegistry";
import type { BuilderNodeData } from "./BuilderCanvas";

interface BuilderNodeProps {
  node: BuilderNodeData;
  selected: boolean;
  onMouseDown: (e: React.MouseEvent) => void;
  onPortMouseDown: (portIdx: number, isOutput: boolean) => (e: React.MouseEvent) => void;
  onPortMouseUp: (portIdx: number, isOutput: boolean) => void;
}

const NODE_W = 180;
const NODE_H = 60;
const PORT_R = 6;

export const BuilderNode = memo(function BuilderNode({
  node, selected, onMouseDown, onPortMouseDown, onPortMouseUp,
}: BuilderNodeProps) {
  const def = getLayerDef(node.type);
  if (!def) return null;

  const inputCount = def.inputs;
  const outputCount = def.outputs;
  const color = def.color;

  // Summary of config
  const configSummary = def.fields
    .slice(0, 2)
    .map(f => {
      const v = node.config[f.key] ?? f.default;
      return `${f.label}: ${v}`;
    })
    .join(" · ");

  return (
    <div
      className="absolute group"
      style={{ left: node.x, top: node.y, width: NODE_W }}
      onMouseDown={onMouseDown}
    >
      {/* Input ports */}
      <div className="absolute -top-[6px] left-0 w-full flex justify-around px-6 pointer-events-none" style={{ height: PORT_R * 2 }}>
        {Array.from({ length: inputCount }).map((_, i) => (
          <div
            key={`in-${i}`}
            className="pointer-events-auto cursor-pointer"
            onMouseUp={() => onPortMouseUp(i, false)}
            onMouseDown={onPortMouseDown(i, false)}
          >
            <div className="w-3 h-3 rounded-full border-2 border-current bg-studio-panel transition-transform hover:scale-150"
              style={{ color: "hsl(var(--primary))" }} />
          </div>
        ))}
      </div>

      {/* Node body */}
      <div
        className={`rounded-lg border-2 cursor-grab active:cursor-grabbing transition-shadow
          ${color}
          ${selected ? "ring-2 ring-primary ring-offset-2 ring-offset-studio-bg shadow-lg" : "shadow-sm hover:shadow-md"}
        `}
        style={{ height: NODE_H }}
      >
        <div className="px-3 py-1.5 h-full flex flex-col justify-center">
          <div className="flex items-center gap-1.5">
            <span className="text-xs opacity-60">{def.icon}</span>
            <span className="text-xs font-semibold truncate">{def.label}</span>
          </div>
          {configSummary && (
            <div className="text-[9px] opacity-50 mt-0.5 truncate">{configSummary}</div>
          )}
        </div>
      </div>

      {/* Output ports */}
      <div className="absolute -bottom-[6px] left-0 w-full flex justify-around px-6 pointer-events-none" style={{ height: PORT_R * 2 }}>
        {Array.from({ length: outputCount }).map((_, i) => (
          <div
            key={`out-${i}`}
            className="pointer-events-auto cursor-pointer"
            onMouseDown={onPortMouseDown(i, true)}
          >
            <div className="w-3 h-3 rounded-full border-2 border-current bg-primary transition-transform hover:scale-150"
              style={{ color: "hsl(var(--primary))" }} />
          </div>
        ))}
      </div>
    </div>
  );
});
