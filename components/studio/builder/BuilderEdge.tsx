// Custom React Flow edge for the model builder — a bezier connection between
// layer nodes with a hover-reveal delete button, matching the house style
// established by PrepFlowPanel/canvas/DeletableEdge.tsx.

import { useState } from "react";
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from "@xyflow/react";
import { X } from "lucide-react";

export interface BuilderEdgeData extends Record<string, unknown> {
  onDelete: (id: string) => void;
}

// Model Builder has no store to pull a `removeConnection` action from (unlike
// PrepFlow's DeletableEdge, which reads one off its Zustand store) — the
// canvas passes it in per-edge as `data.onDelete` when building the edge list.
export function BuilderEdge({
  id,
  data,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
}: EdgeProps) {
  const [hovered, setHovered] = useState(false);
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const onDelete = (data as BuilderEdgeData | undefined)?.onDelete;

  return (
    <>
      {/* Wide, invisible hit-path — the visible stroke is too thin to reliably
          hover to reveal the delete button otherwise. */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={20}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      />
      <BaseEdge id={id} path={edgePath} style={style} markerEnd={markerEnd} />
      <EdgeLabelRenderer>
        <div
          style={{
            position: "absolute",
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            pointerEvents: "all",
            opacity: hovered ? 1 : 0,
            transition: "opacity 0.12s",
          }}
          className="nodrag nopan"
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDelete?.(id);
            }}
            title="Remove connection"
            className="flex h-4 w-4 items-center justify-center rounded-full border border-studio-border bg-studio-panel text-muted-foreground hover:border-destructive hover:text-destructive"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
