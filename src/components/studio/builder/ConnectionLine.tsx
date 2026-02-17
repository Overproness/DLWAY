// SVG bezier curve connection line between nodes

import { memo } from "react";

interface ConnectionLineProps {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  onClick?: () => void;
  selected?: boolean;
  pending?: boolean;
}

export const ConnectionLine = memo(function ConnectionLine({
  x1, y1, x2, y2, onClick, selected, pending,
}: ConnectionLineProps) {
  const dy = Math.abs(y2 - y1);
  const controlOffset = Math.max(40, dy * 0.4);
  
  const d = `M ${x1} ${y1} C ${x1} ${y1 + controlOffset}, ${x2} ${y2 - controlOffset}, ${x2} ${y2}`;

  return (
    <g className={pending ? "" : "cursor-pointer"} onClick={(e) => { e.stopPropagation(); onClick?.(); }}>
      {/* Invisible fat line for click target */}
      {!pending && (
        <path
          d={d}
          fill="none"
          stroke="transparent"
          strokeWidth="12"
          className="pointer-events-auto"
        />
      )}
      {/* Visible line */}
      <path
        d={d}
        fill="none"
        stroke={pending ? "hsl(var(--muted-foreground))" : selected ? "hsl(var(--destructive))" : "hsl(var(--primary))"}
        strokeWidth={selected ? 3 : 2}
        strokeDasharray={pending ? "6 4" : "none"}
        opacity={pending ? 0.5 : 0.6}
        className="pointer-events-none transition-all"
      />
      {/* Arrow at end */}
      {!pending && (
        <circle
          cx={x2} cy={y2} r={3}
          fill="hsl(var(--primary))"
          opacity={0.6}
          className="pointer-events-none"
        />
      )}
    </g>
  );
});
