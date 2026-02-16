import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { X } from "lucide-react";
import type { Field } from "./types";

interface ShelfProps {
  label: string;
  fields: Field[];
  onDrop: (field: Field) => void;
  onRemove: (fieldId: string) => void;
  acceptType?: "dimension" | "measure" | "any";
}

export function Shelf({ label, fields, onDrop, onRemove, acceptType = "any" }: ShelfProps) {
  const [dragOver, setDragOver] = useState(false);

  return (
    <div
      className={`flex items-center gap-2 px-3 py-1.5 min-h-[32px] transition-colors ${
        dragOver ? "bg-primary/10" : ""
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        try {
          const field: Field = JSON.parse(e.dataTransfer.getData("application/json"));
          if (acceptType === "any" || field.type === acceptType) {
            onDrop(field);
          }
        } catch {}
      }}
    >
      <span className="text-[10px] font-semibold uppercase text-muted-foreground w-16 shrink-0">{label}</span>
      <div className="flex items-center gap-1.5 flex-wrap flex-1">
        {fields.map((f) => (
          <Badge
            key={f.id}
            variant="outline"
            className={`text-[10px] h-5 gap-1 cursor-default ${
              f.type === "dimension"
                ? "bg-accent/10 border-accent/30 text-accent"
                : "bg-primary/10 border-primary/30 text-primary"
            }`}
          >
            {f.type === "measure" ? `SUM(${f.name})` : f.name}
            <X
              className="h-2.5 w-2.5 cursor-pointer hover:text-destructive transition-colors"
              onClick={() => onRemove(f.id)}
            />
          </Badge>
        ))}
        {fields.length === 0 && (
          <span className="text-[10px] text-muted-foreground/40 italic">
            Drop {acceptType === "any" ? "fields" : `${acceptType}s`} here
          </span>
        )}
      </div>
    </div>
  );
}
