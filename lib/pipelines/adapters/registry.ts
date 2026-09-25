// Map-based OperationAdapter registry — mirrors lib/jobs/runner.ts's own `handlers` Map exactly
// (same idiom: register by id, look up by id, no switch statement). Lets a DAG validator/
// coordinator resolve a PipelineNode's operationId to a real adapter without hardcoding a list.

import type { OperationAdapter } from "../types";

const registry = new Map<string, OperationAdapter>();

export function registerOperationAdapter(adapter: OperationAdapter): void {
  registry.set(adapter.operationId, adapter);
}

export function getOperationAdapter(operationId: string): OperationAdapter | undefined {
  return registry.get(operationId);
}

export function listOperationAdapters(): OperationAdapter[] {
  return [...registry.values()];
}

/** Test-only: clears the registry so each test file starts from a known state. */
export function resetOperationAdapterRegistryForTests(): void {
  registry.clear();
}
