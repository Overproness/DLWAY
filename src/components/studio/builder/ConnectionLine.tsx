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
  const dx = Math.abs(x2 - x1);
  const dy = Math.abs(y2 - y1);
  const controlOffset = Math.max(60, Math.max(dx, dy) * 0.5);
  
  const d = `M ${x1} ${y1} C ${x1} ${y1 + controlOffset}, ${x2} ${y2 - controlOffset}, ${x2} ${y2}`;

  return (
    <g className={pending ? "" : "cursor-pointer"} onClick={(e) => { e.stopPropagation(); onClick?.(); }}>
      {/* Invisible fat line for click target */}
      {!pending && (
        <path
          d={d}
          fill="none"
          stroke="transparent"
          strokeWidth="16"
          className="pointer-events-auto"
        />
      )}
      {/* Glow effect for selected */}
      {selected && (
        <path
          d={d}
          fill="none"
          stroke="hsl(var(--destructive))"
          strokeWidth="6"
          opacity={0.2}
          className="pointer-events-none"
        />
      )}
      {/* Visible line */}
      <path
        d={d}
        fill="none"
        stroke={
          pending ? "hsl(var(--primary))" :
          selected ? "hsl(var(--destructive))" :
          "hsl(var(--primary))"
        }
        strokeWidth={selected ? 2.5 : pending ? 2 : 1.5}
        strokeDasharray={pending ? "8 5" : "none"}
        opacity={pending ? 0.85 : 0.7}
        className="pointer-events-none transition-all"
      />
      {/* Arrow/dot at end */}
      {!pending && (
        <>
          <circle
            cx={x2} cy={y2} r={4}
            fill="hsl(var(--primary))"
            opacity={0.8}
            className="pointer-events-none"
          />
          <circle
            cx={x1} cy={y1} r={3}
            fill="hsl(var(--primary))"
            opacity={0.5}
            className="pointer-events-none"
          />
        </>
      )}
      {/* Pulsing dot at drag tip for pending */}
      {pending && (
        <circle
          cx={x2} cy={y2} r={5}
          fill="hsl(var(--primary))"
          opacity={0.9}
          className="pointer-events-none animate-pulse"
        />
      )}
    </g>
  );
});
