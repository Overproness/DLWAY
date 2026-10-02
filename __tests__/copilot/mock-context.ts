import type { PermissionDecision, PermissionRequest, ToolContext, TodoItem } from "../../lib/copilot/types";
import { noopHookEngine } from "../../lib/copilot/hooks";

export function makeMockContext(overrides: Partial<ToolContext> & { files?: Record<string, string> } = {}): ToolContext {
  const { files: initialFiles, ...rest } = overrides;
  const files = initialFiles ?? {};
  const sessionTodos: TodoItem[] = [];
  return {
    getFiles: () => files,
    applyChanges: async (changed, deletions = []) => {
      Object.assign(files, changed);
      for (const d of deletions) delete files[d];
    },
    openFile: () => {},
    pyodide: null,
    requestPermission: async (_req: PermissionRequest): Promise<PermissionDecision> => ({ allow: true }),
    turnReadPaths: new Set<string>(),
    abortSignal: new AbortController().signal,
    sessionTodos,
    hooks: noopHookEngine,
    mcpTools: null,
    spawnSubagent: null,
    notebookBridge: null,
    ...rest,
  };
}
