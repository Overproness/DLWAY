"use client";

// "Convert to measure": a column that holds the same number on every row (a Total Customers or Churn Rate saved into the data by an earlier formula) is a measure that was stored
// as a column. The dialog saves a measure on the dataset, so every dashboard on it can use the number for whichever rows are in view, and says what is left to do with the column.

import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { checkMeasure, createMeasureId } from "@/lib/formula/datasetMeasures";
import { HubButton, Callout } from "./ui/hub";

export function ConvertToMeasureDialog({ datasetId, column, value, columns, open, onOpenChange }: { datasetId: string; column: string; value: number; columns: string[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const measures = useDatasetStore((s) => s.datasets[datasetId]?.measures);
  const setMeasures = useDatasetStore((s) => s.setMeasures);
  const existing = useMemo(() => measures ?? [], [measures]);
  const [name, setName] = useState(`${column} (measure)`);
  const [expression, setExpression] = useState(`MAX([${column}])`);
  const [saved, setSaved] = useState(false);

  const check = checkMeasure(name, expression, columns, existing);
  const save = async () => {
    if (!check.ok) return;
    await setMeasures(datasetId, [...existing, { id: createMeasureId(), name: name.trim(), expression: expression.trim() }]);
    setSaved(true);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (setSaved(false), onOpenChange(next))}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Convert {column} to a measure</DialogTitle>
        </DialogHeader>
        {saved ? (
          <div className="flex flex-col gap-3 text-sm">
            <Callout tone="success">Saved the measure “{name.trim()}” on this dataset. Every dashboard built on it can use it now.</Callout>
            <p className="text-muted-foreground">
              The column <span className="font-medium text-foreground">{column}</span> is still in the data. Once the measure replaces it, remove the column in Transform (Choose columns).
            </p>
            <div className="flex justify-end">
              <HubButton variant="solid" size="sm" onClick={() => onOpenChange(false)}>
                Done
              </HubButton>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 text-sm">
            <p className="text-muted-foreground">
              This column holds {value.toLocaleString()} on every row, so it was probably worked out once for the whole table. A measure gives the number for whichever rows are in view: the whole table on a card, one group on a chart, what is left after a slicer.
            </p>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium">Name</span>
              <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Measure name" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium">Formula</span>
              <Input value={expression} onChange={(e) => setExpression(e.target.value)} className="font-mono" aria-label="Measure formula" />
              <span className="text-[11px] text-muted-foreground">
                Write the formula that gives it, such as DISTINCTCOUNT([customerID]) or DIVIDE(COUNTIF([Churn] = &quot;Yes&quot;), COUNTROWS()). MAX([{column}]) gives the same number the column holds.
              </span>
            </label>
            {!check.ok && <p className="text-xs text-hub-danger">{check.message}</p>}
            <div className="flex justify-end gap-2">
              <HubButton variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
                Cancel
              </HubButton>
              <HubButton variant="solid" size="sm" disabled={!check.ok} onClick={() => void save()}>
                Save measure
              </HubButton>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
