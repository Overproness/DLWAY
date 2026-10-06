// A connection between two layers. Hovering it offers the two things you do to a connection:
// put a layer on it, or remove it. The canvas hands both in through `data`, along with whether
// the graph can be edited at all.

import { useState } from "react";
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from "@xyflow/react";
import { Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { NODE_WIDTH, ROW_GAP } from "./nodeMeta";

export interface BuilderEdgeData extends Record<string, unknown> {
  editable: boolean;
  onDelete: (id: string) => void;
  onInsert: (id: string) => void;
}

const CONTROL_CLASS =
  "grid h-[18px] w-[18px] place-items-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition-colors";

/** A connection that skips rows within its own column — a residual connection — would run straight
 *  down behind the layers it skips. It bows out beside the column instead, on the side its target
 *  port is on, so it reads as the separate path it is. Returns the path and its midpoint. */
function skipPath(sourceX: number, sourceY: number, targetX: number, targetY: number): [string, number, number] {
  const bow = (NODE_WIDTH / 2 + 64) * (targetX >= sourceX ? 1 : -1);
  const rise = (targetY - sourceY) / 4;
  const path = `M ${sourceX},${sourceY} C ${sourceX + bow},${sourceY + rise} ${targetX + bow},${targetY - rise} ${targetX},${targetY}`;
  return [path, (sourceX + targetX) / 2 + bow * 0.75, (sourceY + targetY) / 2];
}

export function BuilderEdge({ id, data, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, markerEnd }: EdgeProps) {
  const [hovered, setHovered] = useState(false);
  const skips = Math.abs(targetX - sourceX) < NODE_WIDTH / 2 && targetY - sourceY > ROW_GAP * 1.5;
  const [path, labelX, labelY] = skips ? skipPath(sourceX, sourceY, targetX, targetY) : getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const edge = data as BuilderEdgeData | undefined;
  const lit = hovered || selected;

  return (
    <>
      {/* The hover is taken from the whole edge: BaseEdge draws a wide invisible stroke over the
          thin visible one, and that stroke is what the pointer actually meets. */}
      <g onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
        <BaseEdge
          id={id}
          path={path}
          markerEnd={markerEnd}
          interactionWidth={22}
          style={{ stroke: `hsl(var(--primary) / ${lit ? 0.95 : 0.5})`, strokeWidth: lit ? 2 : 1.5, transition: "stroke 0.12s, stroke-width 0.12s" }}
        />
      </g>
      {edge?.editable && (
        <EdgeLabelRenderer>
          <div
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: hovered ? "all" : "none" }}
            className={cn("nodrag nopan absolute flex items-center gap-1 transition-opacity", hovered ? "opacity-100" : "opacity-0")}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
          >
            <button
              type="button"
              title="Insert a layer here"
              aria-label="Insert a layer on this connection"
              tabIndex={hovered ? 0 : -1}
              onClick={(event) => {
                event.stopPropagation();
                edge.onInsert(id);
              }}
              className={cn(CONTROL_CLASS, "hover:border-primary hover:text-primary")}
            >
              <Plus className="h-3 w-3" />
            </button>
            <button
              type="button"
              title="Remove connection"
              aria-label="Remove this connection"
              tabIndex={hovered ? 0 : -1}
              onClick={(event) => {
                event.stopPropagation();
                edge.onDelete(id);
              }}
              className={cn(CONTROL_CLASS, "hover:border-hub-danger hover:text-hub-danger")}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
