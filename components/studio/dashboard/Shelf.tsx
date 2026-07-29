import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { X, Zap } from "lucide-react";
import type { AggFn, DashboardParameter, Field, ShelfRole } from "./types";
import { AGG_LABELS, AGG_OPTIONS } from "./aggFns";

/** Small lightning-bolt affordance that lets a field pill bind to a list-kind parameter,
 *  so its underlying column can be swapped at view time (Tableau's "use as parameter"). */
function ParamBindButton({
  field,
  parameters,
  onChangeParam,
}: {
  field: Field;
  parameters: DashboardParameter[];
  onChangeParam: (fieldId: string, paramId: string | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  if (parameters.length === 0) return null;
  const bound = parameters.find((p) => p.id === field.paramId);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className={`p-0 leading-none ${bound ? "text-amber-400" : "text-muted-foreground/50 hover:text-muted-foreground"}`}
          title={bound ? `Bound to parameter "${bound.name}"` : "Bind to a parameter"}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(true);
          }}
        >
          <Zap className="h-2.5 w-2.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-40 p-1" align="start">
        <button
          className={`w-full text-left px-2 py-1 text-[10px] rounded hover:bg-muted/50 transition-colors ${
            !field.paramId ? "text-primary font-semibold" : ""
          }`}
          onClick={() => {
            onChangeParam(field.id, undefined);
            setOpen(false);
          }}
        >
          None (fixed field)
        </button>
        {parameters.map((p) => (
          <button
            key={p.id}
            className={`w-full text-left px-2 py-1 text-[10px] rounded hover:bg-muted/50 transition-colors ${
              field.paramId === p.id ? "text-primary font-semibold" : ""
            }`}
            onClick={() => {
              onChangeParam(field.id, p.id);
              setOpen(false);
            }}
          >
            {p.name}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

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
  /** List-kind parameters available for binding — omit/empty to hide the bind affordance entirely. */
  parameters?: DashboardParameter[];
  onChangeParam?: (fieldId: string, paramId: string | undefined) => void;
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
  parameters,
  onChangeParam,
}: {
  field: Field;
  shelfRole: ShelfRole;
  onRemove: (id: string) => void;
  onChangeAgg?: (id: string, agg: AggFn) => void;
  parameters?: DashboardParameter[];
  onChangeParam?: (fieldId: string, paramId: string | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const agg = field.agg ?? "sum";
  const boundParam = parameters?.find((p) => p.id === field.paramId);
  const label = boundParam ? boundParam.name : `${AGG_LABELS[agg]}(${field.name})`;

  const badge = (
    <Badge
      variant="outline"
      draggable
      onDragStart={(e) => dragFieldOut(e, field, shelfRole)}
      className={`text-[10px] h-5 gap-1 cursor-grab active:cursor-grabbing bg-primary/10 border-primary/30 text-primary max-w-[10rem]`}
      onClick={() => onChangeAgg && setOpen(true)}
    >
      <span className="truncate min-w-0" title={label}>{label}</span>
      {parameters && onChangeParam && (
        <ParamBindButton field={field} parameters={parameters} onChangeParam={onChangeParam} />
      )}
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

export function Shelf({
  label,
  shelfRole,
  fields,
  onDrop,
  onRemove,
  onChangeAgg,
  acceptType = "any",
  parameters,
  onChangeParam,
}: ShelfProps) {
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
            <AggBadge
              key={f.id}
              field={f}
              shelfRole={shelfRole}
              onRemove={onRemove}
              onChangeAgg={onChangeAgg}
              parameters={parameters}
              onChangeParam={onChangeParam}
            />
          ) : (
            <Badge
              key={f.id}
              variant="outline"
              draggable
              onDragStart={(e) => dragFieldOut(e, f, shelfRole)}
              className="text-[10px] h-5 gap-1 cursor-grab active:cursor-grabbing bg-accent/10 border-accent/30 text-accent max-w-[10rem]"
            >
              <span className="truncate min-w-0" title={parameters?.find((p) => p.id === f.paramId)?.name ?? f.name}>
                {parameters?.find((p) => p.id === f.paramId)?.name ?? f.name}
              </span>
              {parameters && onChangeParam && (
                <ParamBindButton field={f} parameters={parameters} onChangeParam={onChangeParam} />
              )}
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
