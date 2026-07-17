import { useMemo } from "react";
import { usePrepFlowStore } from "../../../../lib/ml/preprocessing/prepFlowStore";

const EMPTY_COLUMNS: string[] = [];

/** Column-name list for the live upstream schema, safe for use inside a Zustand selector-driven
 *  render: selects the stable `inputSchema` object reference (changes only when the schema
 *  itself changes) and derives the `.map(c => c.name)` list via useMemo, instead of doing the
 *  `.map()` inside the selector callback itself. A selector that returns a freshly-allocated
 *  array/object on every call — even when the underlying data hasn't changed — makes
 *  useSyncExternalStore's getSnapshot() return a "changed" value on every check, which crashes
 *  with "Maximum update depth exceeded" (this exact bug hit KeyPairsField/ConditionsField/etc.). */
export function useSchemaColumnNames(): string[] {
  const inputSchema = usePrepFlowStore((s) => s.inputSchema);
  return useMemo(() => inputSchema?.columns.map((c) => c.name) ?? EMPTY_COLUMNS, [inputSchema]);
}

/** Same as useSchemaColumnNames but for the second (right-side) input schema — only populated
 *  while a multi-input node (join/union) is open in NodeConfigPanel. */
export function useSchemaRightColumnNames(): string[] {
  const inputSchemaRight = usePrepFlowStore((s) => s.inputSchemaRight);
  return useMemo(() => inputSchemaRight?.columns.map((c) => c.name) ?? EMPTY_COLUMNS, [inputSchemaRight]);
}
