// dashboard/FieldList.tsx
import { GripVertical, ArrowLeftRight, FunctionSquare, Plus } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { CalculatedField, Field } from "./types";
import { calculatedFieldColumnId } from "./calculatedFields";
import { CalculatedFieldEditor } from "./CalculatedFieldEditor";

interface FieldListProps {
  dimensions: Field[];
  measures: Field[];
  onDragStart: (field: Field) => void;
  onToggleType?: (field: Field) => void;
  calculatedFields?: CalculatedField[];
  sampleRows?: Record<string, unknown>[];
  onSaveCalculatedField?: (existing: CalculatedField | undefined, name: string, expression: string, resultType: "measure" | "dimension") => void;
  onDeleteCalculatedField?: (id: string) => void;
}

export function FieldList({
  dimensions,
  measures,
  onDragStart,
  onToggleType,
  calculatedFields = [],
  sampleRows = [],
  onSaveCalculatedField,
  onDeleteCalculatedField,
}: FieldListProps) {
  const canCreateCalc = !!onSaveCalculatedField;
  const allFields = [...dimensions, ...measures];
  const findCalc = (field: Field): CalculatedField | undefined =>
    field.calc ? calculatedFields.find((cf) => calculatedFieldColumnId(cf.id) === field.id) : undefined;

  const renderField = (field: Field) => {
    const calc = findCalc(field);
    const row = (
      <div
        key={field.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("application/json", JSON.stringify(field));
          e.dataTransfer.effectAllowed = "copy";
          onDragStart(field);
        }}
        className="group flex items-center gap-1.5 px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted/50 rounded cursor-grab active:cursor-grabbing transition-colors"
      >
        <GripVertical className="h-3 w-3 opacity-30 shrink-0" />
        {calc ? (
          <FunctionSquare className="h-3 w-3 text-primary shrink-0" />
        ) : (
          <div className={`h-2 w-2 rounded-sm shrink-0 ${field.type === "dimension" ? "bg-accent" : "bg-primary"}`} />
        )}
        <span className="truncate flex-1">{field.name}</span>
        {onToggleType && !calc && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                className="opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity shrink-0"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleType(field);
                }}
              >
                <ArrowLeftRight className="h-3 w-3" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" className="text-[10px]">
              Convert to {field.type === "dimension" ? "measure" : "dimension"}
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    );

    if (!calc || !onSaveCalculatedField) return row;

    return (
      <CalculatedFieldEditor
        key={field.id}
        trigger={<div onClick={(e) => e.stopPropagation()}>{row}</div>}
        existing={calc}
        availableFields={allFields.filter((f) => f.id !== field.id)}
        sampleRows={sampleRows}
        onSave={(name, expression, resultType) => onSaveCalculatedField(calc, name, expression, resultType)}
        onDelete={onDeleteCalculatedField ? () => onDeleteCalculatedField(calc.id) : undefined}
      />
    );
  };

  return (
    // No w-* or shrink-0 here — the animated wrapper in Dashboard.tsx owns sizing
    <aside className="h-full bg-studio-sidebar border-r border-studio-border flex flex-col">
      <div className="px-3 py-2 flex items-center justify-between border-b border-studio-border shrink-0">
        <span className="text-[11px] font-semibold uppercase text-muted-foreground tracking-wider">Data</span>
        {canCreateCalc && (
          <CalculatedFieldEditor
            trigger={
              <button
                className="text-muted-foreground hover:text-primary transition-colors"
                title="New calculated field"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            }
            availableFields={allFields}
            sampleRows={sampleRows}
            onSave={(name, expression, resultType) => onSaveCalculatedField(undefined, name, expression, resultType)}
          />
        )}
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
