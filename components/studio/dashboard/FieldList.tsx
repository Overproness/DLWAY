// dashboard/FieldList.tsx
import { GripVertical } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { Field } from "./types";

interface FieldListProps {
  dimensions: Field[];
  measures: Field[];
  onDragStart: (field: Field) => void;
}

export function FieldList({ dimensions, measures, onDragStart }: FieldListProps) {
  const renderField = (field: Field) => (
    <div
      key={field.id}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("application/json", JSON.stringify(field));
        e.dataTransfer.effectAllowed = "copy";
        onDragStart(field);
      }}
      className="flex items-center gap-1.5 px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted/50 rounded cursor-grab active:cursor-grabbing transition-colors"
    >
      <GripVertical className="h-3 w-3 opacity-30" />
      <div className={`h-2 w-2 rounded-sm ${field.type === "dimension" ? "bg-accent" : "bg-primary"}`} />
      {field.name}
    </div>
  );

  return (
    // No w-* or shrink-0 here — the animated wrapper in Dashboard.tsx owns sizing
    <aside className="h-full bg-studio-sidebar border-r border-studio-border flex flex-col">
      <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border shrink-0">
        Data
      </div>
      <ScrollArea className="flex-1 p-2">
        <div className="mb-4">
          <div className="text-[10px] font-semibold uppercase text-muted-foreground/60 tracking-wider px-2 mb-2">
            Dimensions
          </div>
          {dimensions.map(renderField)}
        </div>
        <div>
          <div className="text-[10px] font-semibold uppercase text-muted-foreground/60 tracking-wider px-2 mb-2">
            Measures
          </div>
          {measures.map(renderField)}
        </div>
      </ScrollArea>
    </aside>
  );
}