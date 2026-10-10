// dashboard/CalculatedFieldEditor.tsx
// Tableau-style "Create Calculated Field" popover — a name + formula bar with
// live validation/type-inference, plus a clickable list of available fields
// to insert bracket-references without typing field names by hand.
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { FunctionSquare, Trash2 } from "lucide-react";
import { FormulaEditor } from "@/components/studio/formula/FormulaEditor";
import type { CalculatedField, Field } from "./types";
import { inferResultType } from "./calculatedFields";

interface CalculatedFieldEditorProps {
  trigger: React.ReactNode;
  existing?: CalculatedField;
  availableFields: Field[];
  sampleRows: Record<string, unknown>[];
  onSave: (name: string, expression: string, resultType: "measure" | "dimension") => void;
  onDelete?: () => void;
}

export function CalculatedFieldEditor({
  trigger,
  existing,
  availableFields,
  sampleRows,
  onSave,
  onDelete,
}: CalculatedFieldEditorProps) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(existing?.name ?? "");
  const [expression, setExpression] = useState(existing?.expression ?? "");
  const [resultTypeOverride, setResultTypeOverride] = useState<"measure" | "dimension" | null>(
    existing?.resultType ?? null,
  );

  const fieldColumns = useMemo(() => availableFields.map((f) => ({ name: f.name, type: f.type })), [availableFields]);
  const validation = expression.trim() ? inferResultType(expression, sampleRows) : null;
  const resultType = resultTypeOverride ?? (validation?.ok ? validation.resultType : "measure");
  const canSave = name.trim().length > 0 && expression.trim().length > 0 && (!validation || validation.ok);

  const insertField = (fieldName: string) => {
    setExpression((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}[${fieldName}]`);
  };

  const reset = () => {
    setName(existing?.name ?? "");
    setExpression(existing?.expression ?? "");
    setResultTypeOverride(existing?.resultType ?? null);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) reset();
      }}
    >
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        className="w-80 p-3 space-y-2.5"
        align="start"
        // The Formulas window opens from inside this popover. Clicking in it is not "outside".
        onInteractOutside={(e) => {
          if ((e.target as HTMLElement | null)?.closest('[role="dialog"]')) e.preventDefault();
        }}
      >
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold flex items-center gap-1.5">
            <FunctionSquare className="h-3.5 w-3.5 text-primary" />
            {existing ? "Edit Calculated Field" : "New Calculated Field"}
          </div>
          {existing && onDelete && (
            <button
              className="text-muted-foreground hover:text-destructive transition-colors"
              onClick={() => {
                onDelete();
                setOpen(false);
              }}
              title="Delete calculated field"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <Input
          className="h-7 text-xs"
          placeholder="Field name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <FormulaEditor
          value={expression}
          onChange={setExpression}
          columns={fieldColumns}
          sampleRows={sampleRows.slice(0, 3)}
          placeholder={'e.g. [Sales] - [Discount]\nor IF [Sales] > 5000 THEN "Outlier" ELSE "Normal" END'}
          rows={4}
        />
        <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <span>Result:</span>
          {(["measure", "dimension"] as const).map((rt) => (
            <button
              key={rt}
              className={`px-1.5 py-0.5 rounded border transition-colors ${
                resultType === rt ? "bg-primary/15 border-primary/40 text-primary" : "border-studio-border"
              }`}
              onClick={() => setResultTypeOverride(rt)}
            >
              {rt}
            </button>
          ))}
        </div>
        <div>
          <div className="text-[9px] uppercase tracking-wider text-muted-foreground/70 mb-1">Insert field</div>
          <ScrollArea className="h-20 border border-studio-border rounded p-1">
            {availableFields.map((f) => (
              <button
                key={f.id}
                className="flex items-center gap-1.5 w-full text-left px-1.5 py-0.5 text-[10px] rounded hover:bg-muted/50 transition-colors"
                onClick={() => insertField(f.name)}
              >
                <div className={`h-1.5 w-1.5 rounded-sm shrink-0 ${f.type === "dimension" ? "bg-accent" : "bg-primary"}`} />
                <span className="truncate">{f.name}</span>
              </button>
            ))}
            {availableFields.length === 0 && (
              <div className="text-[10px] text-muted-foreground/60 p-1.5">No fields loaded yet.</div>
            )}
          </ScrollArea>
        </div>
        <Button
          size="sm"
          className="h-7 w-full text-xs"
          disabled={!canSave}
          onClick={() => {
            onSave(name.trim(), expression.trim(), resultType);
            setOpen(false);
          }}
        >
          Save
        </Button>
      </PopoverContent>
    </Popover>
  );
}
