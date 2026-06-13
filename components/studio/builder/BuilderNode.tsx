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
  isPendingConnection?: boolean;
}

const NODE_W = 180;
const NODE_H = 64;

export const BuilderNode = memo(function BuilderNode({
  node, selected, onMouseDown, onPortMouseDown, onPortMouseUp, isPendingConnection,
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

  const portSpacingInput = NODE_W / (inputCount + 1);
  const portSpacingOutput = NODE_W / (outputCount + 1);

  return (
    <div
      className="absolute group"
      style={{ left: node.x, top: node.y, width: NODE_W }}
      onMouseDown={onMouseDown}
    >
      {/* Input ports */}
      {Array.from({ length: inputCount }).map((_, i) => {
        const portX = portSpacingInput * (i + 1);
        return (
          <div
            key={`in-${i}`}
            className="absolute z-10"
            style={{ left: portX - 12, top: -12 }}
            onMouseUp={() => onPortMouseUp(i, false)}
            onMouseDown={onPortMouseDown(i, false)}
          >
            {/* Large invisible hit target */}
            <div className="absolute rounded-full cursor-crosshair" style={{ width: 36, height: 36, top: -6, left: -6 }} />
            {/* Visible port */}
            <div
              className={`w-6 h-6 rounded-full border-2 flex items-center justify-center cursor-crosshair transition-all duration-150
                hover:scale-125 hover:shadow-[0_0_8px_2px_hsl(var(--primary)/0.6)]
                ${isPendingConnection ? "bg-primary/30 border-primary animate-pulse" : "bg-studio-panel border-primary/70 hover:bg-primary/20"}
              `}
            >
              <div className="w-2 h-2 rounded-full bg-primary/60" />
            </div>
            {/* IN label on hover */}
            <div className="absolute -top-5 left-1/2 -translate-x-1/2 text-[8px] font-bold text-primary opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap">IN</div>
          </div>
        );
      })}

      {/* Node body */}
      <div
        className={`rounded-xl border-2 cursor-grab active:cursor-grabbing transition-all duration-150
          ${color}
          ${selected
            ? "ring-2 ring-primary ring-offset-2 ring-offset-studio-bg shadow-[0_0_20px_hsl(var(--primary)/0.3)] scale-[1.02]"
            : "shadow-md hover:shadow-[0_4px_20px_hsl(var(--foreground)/0.15)] hover:scale-[1.01]"
          }
        `}
        style={{ height: NODE_H }}
      >
        <div className="px-3 py-2 h-full flex flex-col justify-center">
          <div className="flex items-center gap-1.5">
            <span className="text-sm opacity-70">{def.icon}</span>
            <span className="text-xs font-semibold truncate">{def.label}</span>
          </div>
          {configSummary && (
            <div className="text-[9px] opacity-50 mt-0.5 truncate leading-tight">{configSummary}</div>
          )}
        </div>
      </div>

      {/* Output ports */}
      {Array.from({ length: outputCount }).map((_, i) => {
        const portX = portSpacingOutput * (i + 1);
        return (
          <div
            key={`out-${i}`}
            className="absolute z-10"
            style={{ left: portX - 12, bottom: -12 }}
            onMouseDown={onPortMouseDown(i, true)}
          >
            {/* Large invisible hit target */}
            <div className="absolute rounded-full cursor-crosshair" style={{ width: 36, height: 36, top: -6, left: -6 }} />
            {/* Visible port */}
            <div
              className="w-6 h-6 rounded-full border-2 flex items-center justify-center cursor-crosshair transition-all duration-150
                hover:scale-125 hover:shadow-[0_0_8px_2px_hsl(var(--primary)/0.6)]
                bg-primary/20 border-primary hover:bg-primary/40"
            >
              <div className="w-2 h-2 rounded-full bg-primary" />
            </div>
            {/* OUT label on hover */}
            <div className="absolute -bottom-5 left-1/2 -translate-x-1/2 text-[8px] font-bold text-primary opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap">OUT</div>
          </div>
        );
      })}
    </div>
  );
});
