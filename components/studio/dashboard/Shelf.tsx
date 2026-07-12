import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { X } from "lucide-react";
import type { AggFn, Field, ShelfRole } from "./types";
import { AGG_LABELS, AGG_OPTIONS } from "./aggFns";

// Field pills already on a shelf are draggable back out — carries the same
// "application/json" Field payload FieldList uses, plus this shelf's own
// role so the destination shelf can tell Dashboard.tsx to move (remove from
// here, add there) instead of just copying.
const ORIGIN_SHELF_MIME = "application/dlway-origin-shelf";

interface ShelfProps {
  label: string;
  shelfRole: ShelfRole;
  fields: Field[];
  onDrop: (field: Field, originShelf?: ShelfRole) => void;
  onRemove: (fieldId: string) => void;
  onChangeAgg?: (fieldId: string, agg: AggFn) => void;
  acceptType?: "dimension" | "measure" | "any";
}

function dragFieldOut(e: React.DragEvent, field: Field, shelfRole: ShelfRole) {
  e.dataTransfer.setData("application/json", JSON.stringify(field));
  e.dataTransfer.setData(ORIGIN_SHELF_MIME, shelfRole);
  e.dataTransfer.effectAllowed = "move";
}

function AggBadge({
  field,
  shelfRole,
  onRemove,
  onChangeAgg,
}: {
  field: Field;
  shelfRole: ShelfRole;
  onRemove: (id: string) => void;
  onChangeAgg?: (id: string, agg: AggFn) => void;
}) {
  const [open, setOpen] = useState(false);
  const agg = field.agg ?? "sum";
  const label = `${AGG_LABELS[agg]}(${field.name})`;

  const badge = (
    <Badge
      variant="outline"
      draggable
      onDragStart={(e) => dragFieldOut(e, field, shelfRole)}
      className={`text-[10px] h-5 gap-1 cursor-grab active:cursor-grabbing bg-primary/10 border-primary/30 text-primary`}
      onClick={() => onChangeAgg && setOpen(true)}
    >
      {label}
      <X
        className="h-2.5 w-2.5 cursor-pointer hover:text-destructive transition-colors"
        onClick={(e) => {
          e.stopPropagation();
          onRemove(field.id);
        }}
      />
    </Badge>
  );

  if (!onChangeAgg) return badge;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{badge}</PopoverTrigger>
      <PopoverContent className="w-32 p-1" align="start">
        {AGG_OPTIONS.map((opt) => (
          <button
            key={opt}
            className={`w-full text-left px-2 py-1 text-[10px] rounded hover:bg-muted/50 transition-colors ${
              agg === opt ? "text-primary font-semibold" : ""
            }`}
            onClick={() => {
              onChangeAgg(field.id, opt);
              setOpen(false);
            }}
          >
            {AGG_LABELS[opt]}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

export function Shelf({ label, shelfRole, fields, onDrop, onRemove, onChangeAgg, acceptType = "any" }: ShelfProps) {
  const [dragOver, setDragOver] = useState(false);

  return (
    <div
      className={`flex items-center gap-2 px-3 py-1.5 min-h-[32px] transition-colors ${
        dragOver ? "bg-primary/10" : ""
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = e.dataTransfer.types.includes(ORIGIN_SHELF_MIME) ? "move" : "copy";
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        try {
          const field: Field = JSON.parse(e.dataTransfer.getData("application/json"));
          const originShelf = (e.dataTransfer.getData(ORIGIN_SHELF_MIME) || undefined) as ShelfRole | undefined;
          if (acceptType === "any" || field.type === acceptType) {
            onDrop(field, originShelf);
          }
        } catch {}
      }}
    >
      <span className="text-[10px] font-semibold uppercase text-muted-foreground w-16 shrink-0">{label}</span>
      <div className="flex items-center gap-1.5 flex-wrap flex-1">
        {fields.map((f) =>
          f.type === "measure" ? (
            <AggBadge key={f.id} field={f} shelfRole={shelfRole} onRemove={onRemove} onChangeAgg={onChangeAgg} />
          ) : (
            <Badge
              key={f.id}
              variant="outline"
              draggable
              onDragStart={(e) => dragFieldOut(e, f, shelfRole)}
              className="text-[10px] h-5 gap-1 cursor-grab active:cursor-grabbing bg-accent/10 border-accent/30 text-accent"
            >
              {f.name}
              <X
                className="h-2.5 w-2.5 cursor-pointer hover:text-destructive transition-colors"
                onClick={() => onRemove(f.id)}
              />
            </Badge>
          ),
        )}
        {fields.length === 0 && (
          <span className="text-[10px] text-muted-foreground/40 italic">
            Drop {acceptType === "any" ? "fields" : `${acceptType}s`} here
          </span>
        )}
      </div>
    </div>
  );
}
