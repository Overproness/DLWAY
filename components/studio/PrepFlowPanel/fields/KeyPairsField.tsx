"use client";
import { Plus, X } from "lucide-react";
import { Button } from "../../../ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../ui/select";
import { useSchemaColumnNames, useSchemaRightColumnNames } from "./useSchemaColumns";

export interface KeyPair {
  left: string;
  right: string;
}

interface KeyPairsFieldProps {
  value: KeyPair[];
  onChange: (value: KeyPair[]) => void;
}

export function KeyPairsField({ value, onChange }: KeyPairsFieldProps) {
  const leftColumns = useSchemaColumnNames();
  const rightColumns = useSchemaRightColumnNames();
  const pairs = value ?? [];

  const update = (index: number, patch: Partial<KeyPair>) => {
    const next = pairs.map((p, i) => (i === index ? { ...p, ...patch } : p));
    onChange(next);
  };

  return (
    <div className="space-y-2">
      {pairs.map((pair, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <Select value={pair.left} onValueChange={(v) => update(i, { left: v })}>
            <SelectTrigger className="h-8 text-xs flex-1"><SelectValue placeholder="Left column…" /></SelectTrigger>
            <SelectContent>
              {leftColumns.map(c => <SelectItem key={c} value={c} className="text-xs">{c}</SelectItem>)}
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">=</span>
          <Select value={pair.right} onValueChange={(v) => update(i, { right: v })}>
            <SelectTrigger className="h-8 text-xs flex-1"><SelectValue placeholder="Right column…" /></SelectTrigger>
            <SelectContent>
              {rightColumns.map(c => <SelectItem key={c} value={c} className="text-xs">{c}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 flex-shrink-0"
            onClick={() => onChange(pairs.filter((_, idx) => idx !== i))}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="gap-1.5"
        onClick={() => onChange([...pairs, { left: "", right: "" }])}
      >
        <Plus className="h-3.5 w-3.5" />
        Add key pair
      </Button>
    </div>
  );
}
