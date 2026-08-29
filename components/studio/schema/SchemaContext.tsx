"use client";
import { createContext, useContext, useMemo } from "react";
import type { DatasetSchema } from "../../../lib/ml/preprocessing/columnSchema";

/**
 * Decouples the shared params-form stack (ParamsForm + fields/*) from PrepFlow's
 * Zustand store, so the same components can be reused by the DataHub Transform
 * window (chunk 9) without dragging in usePrepFlowStore. PrepFlow provides this
 * via PrepFlowSchemaBridge; DataHub will provide its own equivalent bridge from
 * its transform session state.
 */
export interface SchemaContextValue {
  inputSchema: DatasetSchema | null;
  inputSchemaRight: DatasetSchema | null;
  /**
   * Replaces ParamsForm's former direct `window.confirm` call for the fuzzy-matching
   * guardrail. Defaults to a `window.confirm`-backed implementation when a host
   * doesn't supply one, so behavior is unchanged for callers that don't override it.
   */
  confirmExpensive?(message: string): Promise<boolean>;
}

const EMPTY_SCHEMA_CONTEXT: SchemaContextValue = { inputSchema: null, inputSchemaRight: null };

const SchemaContext = createContext<SchemaContextValue>(EMPTY_SCHEMA_CONTEXT);

export function SchemaProvider({
  value,
  children,
}: {
  value: SchemaContextValue;
  children: React.ReactNode;
}) {
  return <SchemaContext.Provider value={value}>{children}</SchemaContext.Provider>;
}

export function useSchemaContext(): SchemaContextValue {
  return useContext(SchemaContext);
}

async function defaultConfirmExpensive(message: string): Promise<boolean> {
  if (typeof window === "undefined") return true;
  return window.confirm(message);
}

/** Resolves the effective confirm function: the host's override, or the window.confirm fallback. */
export function useConfirmExpensive(): (message: string) => Promise<boolean> {
  const { confirmExpensive } = useSchemaContext();
  return confirmExpensive ?? defaultConfirmExpensive;
}

const EMPTY_COLUMNS: string[] = [];

/** Column-name list for the live upstream schema. See the note in the old
 *  PrepFlowPanel/fields/useSchemaColumns.ts (now a re-export of this) on why the
 *  `.map()` must happen in a useMemo keyed on the schema object reference, not
 *  inside a Zustand selector: a selector returning a freshly-allocated array on
 *  every call makes useSyncExternalStore's getSnapshot() report "changed" on every
 *  check, which crashes with "Maximum update depth exceeded" (hit KeyPairsField/
 *  ConditionsField/etc. previously). The same hazard applies to an unmemoized
 *  context value, which is why SchemaProvider callers must useMemo their `value`. */
export function useSchemaColumnNames(): string[] {
  const { inputSchema } = useSchemaContext();
  return useMemo(() => inputSchema?.columns.map((c) => c.name) ?? EMPTY_COLUMNS, [inputSchema]);
}

/** Same as useSchemaColumnNames but for the second (right-side) input schema — only populated
 *  while a multi-input node/step (join/union) is being configured. */
export function useSchemaRightColumnNames(): string[] {
  const { inputSchemaRight } = useSchemaContext();
  return useMemo(() => inputSchemaRight?.columns.map((c) => c.name) ?? EMPTY_COLUMNS, [inputSchemaRight]);
}
