"use client";
import { useMemo } from "react";
import { usePrepFlowStore } from "../../../lib/ml/preprocessing/prepFlowStore";
import { SchemaProvider, type SchemaContextValue } from "../schema/SchemaContext";

/** Supplies the surface-agnostic SchemaContext from PrepFlow's Zustand store, so
 *  ParamsForm + fields/* (rendered inside NodeConfigPanel) stay decoupled from
 *  usePrepFlowStore while PrepFlow itself keeps working unchanged. */
export function PrepFlowSchemaBridge({ children }: { children: React.ReactNode }) {
  const inputSchema = usePrepFlowStore((s) => s.inputSchema);
  const inputSchemaRight = usePrepFlowStore((s) => s.inputSchemaRight);

  // Must be memoized — an unmemoized context value re-triggers every consumer on every
  // render of this bridge, and (per SchemaContext.tsx's note) an unstable value feeding
  // a useMemo'd selector downstream risks the same "Maximum update depth exceeded" class
  // of bug the old useSchemaColumns.ts selector had.
  const value = useMemo<SchemaContextValue>(
    () => ({ inputSchema, inputSchemaRight }),
    [inputSchema, inputSchemaRight],
  );

  return <SchemaProvider value={value}>{children}</SchemaProvider>;
}
