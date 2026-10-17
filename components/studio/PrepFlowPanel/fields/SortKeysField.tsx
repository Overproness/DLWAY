"use client";
import { Plus, X, ArrowUp, ArrowDown } from "lucide-react";
import { Button } from "../../../ui/button";
import { Input } from "../../../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../ui/select";
import { useSchemaColumnNames } from "./useSchemaColumns";
import type { SortKey } from "../../../../lib/ml/preprocessing/types";

interface SortKeysFieldProps {
  value: SortKey[];
  onChange: (value: SortKey[]) => void;
}

export function SortKeysField({ value, onChange }: SortKeysFieldProps) {
  const columns = useSchemaColumnNames();
  const keys = value ?? [];

  const update = (index: number, patch: Partial<SortKey>) => {
    onChange(keys.map((k, i) => (i === index ? { ...k, ...patch } : k)));
  };

  return (
    <div className="space-y-2">
      {keys.map((k, i) => (
        <div key={i} className="space-y-1">
        <div className="flex items-center gap-1.5">
          <Select value={k.column} onValueChange={(v) => update(i, { column: v })}>
            <SelectTrigger className="h-8 text-xs flex-1"><SelectValue placeholder="Column…" /></SelectTrigger>
            <SelectContent>
              {columns.map((c) => <SelectItem key={c} value={c} className="text-xs">{c}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8 flex-shrink-0"
            onClick={() => update(i, { direction: k.direction === "asc" ? "desc" : "asc" })}
            title={k.direction === "asc" ? "Ascending" : "Descending"}
          >
            {k.direction === "asc" ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 flex-shrink-0"
            onClick={() => onChange(keys.filter((_, idx) => idx !== i))}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
        <Input
          className="h-7 text-xs"
          value={(k.order ?? []).join(", ")}
          placeholder="Custom order, e.g. Jan, Feb, Mar (empty = the usual order)"
          aria-label="Custom order of values"
          onChange={(e) => update(i, { order: e.target.value === "" ? undefined : e.target.value.split(",").map((v) => v.trim()) })}
        />
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="gap-1.5"
        onClick={() => onChange([...keys, { column: columns[0] ?? "", direction: "asc" }])}
      >
        <Plus className="h-3.5 w-3.5" />
        Add sort key
      </Button>
    </div>
  );
}
