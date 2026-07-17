"use client";
import { ScrollArea } from "../../../ui/scroll-area";
import { getAllTransforms } from "../../../../lib/ml/preprocessing/registry";
import { CATEGORY_COLORS } from "../categoryColors";
import type { TransformCategory } from "../../../../lib/ml/preprocessing/types";

// Same taxonomy AddStepMenu.tsx used — registry-driven, mirrors the backend Step.type
// categories 1:1 (PLAN §3.2) rather than maintaining a second, hand-written list.
const CATEGORY_ORDER: TransformCategory[] = [
  "combine", "row", "structural", "cleaning", "aggregate", "derive", "code",
  "encoding", "scaling", "text",
  "datetime", "timeseries", "imbalance", "validation", "mlprep",
  "featureEngineering", "imaging", "audio", "specialized",
];

export const PALETTE_DRAG_MIME = "application/prepflow-node-template";

/** Draggable node-template list, grouped by category — the replacement for the old "Add Step"
 *  menu (PLAN §1: no more click-to-insert-preconfigured-step). Dragging a template onto the
 *  canvas creates an unconfigured node with zero params; the user wires its input port(s) and
 *  fills in its config panel before it can run. */
export function NodePalette() {
  const transforms = getAllTransforms();
  const byCategory = CATEGORY_ORDER.reduce<Record<string, typeof transforms>>((acc, cat) => {
    const group = transforms.filter((t) => t.category === cat);
    if (group.length) acc[cat] = group;
    return acc;
  }, {});

  return (
    <ScrollArea className="min-w-0 flex-1">
      <div className="space-y-3 p-2">
        {Object.entries(byCategory).map(([category, items]) => (
          <div key={category}>
            <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{category}</p>
            <div className="space-y-1">
              {items.map((t) => (
                <div
                  key={t.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(PALETTE_DRAG_MIME, t.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  title={t.description}
                  className="flex cursor-grab items-center gap-1.5 rounded border border-studio-border px-2 py-1 text-xs hover:bg-muted active:cursor-grabbing"
                >
                  <span className={`h-2 w-2 flex-shrink-0 rounded-full ${(CATEGORY_COLORS[t.category] ?? "bg-gray-100").split(" ")[0]}`} />
                  <span className="truncate">{t.name}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </ScrollArea>
  );
}
