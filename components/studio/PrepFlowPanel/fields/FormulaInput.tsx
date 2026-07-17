"use client";
import { useState } from "react";
import { Input } from "../../../ui/input";
import { useSchemaColumnNames } from "./useSchemaColumns";

interface FormulaInputProps {
  value: string;
  onChange: (value: string) => void;
}

/** Single-line expression input with a simple column-name autocomplete dropdown — backs
 *  derive_column's formula param. Reuses the dashboard's calculated-field expression syntax
 *  ([Column Name] / bare identifiers), see lib/ml/preprocessing/expressionEngine.ts. */
export function FormulaInput({ value, onChange }: FormulaInputProps) {
  const columns = useSchemaColumnNames();
  const [focused, setFocused] = useState(false);

  const lastWord = value.split(/[\s()+\-*/,]/).pop() ?? "";
  const suggestions = lastWord.length > 0
    ? columns.filter(c => c.toLowerCase().includes(lastWord.toLowerCase()) && c !== lastWord).slice(0, 6)
    : [];

  const applySuggestion = (col: string) => {
    const idx = value.length - lastWord.length;
    onChange(`${value.slice(0, idx)}[${col}]`);
  };

  return (
    <div className="relative">
      <Input
        className="h-8 font-mono text-xs"
        value={value ?? ""}
        placeholder="e.g. [price] * [quantity]"
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => window.setTimeout(() => setFocused(false), 150)}
      />
      {focused && suggestions.length > 0 && (
        <div className="absolute z-10 mt-1 w-full rounded-md border bg-popover shadow-md">
          {suggestions.map((col) => (
            <button
              key={col}
              type="button"
              className="block w-full px-2 py-1 text-left text-xs hover:bg-muted"
              onMouseDown={(e) => { e.preventDefault(); applySuggestion(col); }}
            >
              {col}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
