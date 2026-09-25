// The script files saved in the project (the Code editor's session), for importing one into a code
// step. Reads the persisted session copy, so unsaved edits in an open editor tab aren't seen until
// the editor has saved them — the import says which saved copy it took.

import { loadSavedProjects } from "@/lib/project-store";
import type { CodeRuntime } from "../ml/codeRun";

const EXTENSIONS: Record<CodeRuntime, RegExp> = {
  javascript: /\.(?:m?js|cjs|ts)$/i,
  python: /\.py$/i,
};

/** Every text file of the project, by path — empty when the project has no saved session. */
export function readProjectFiles(projectId: string): Record<string, string> {
  const session = loadSavedProjects().find((project) => project.id === projectId);
  return session?.fileContents ?? {};
}

/** The project's scripts a step of this runtime can run, sorted by path. Generated and dependency folders are left out. */
export function listProjectScripts(projectId: string, runtime: CodeRuntime): string[] {
  return Object.keys(readProjectFiles(projectId))
    .filter((path) => EXTENSIONS[runtime].test(path) && !/(^|\/)(node_modules|\.git|\.dlway)\//.test(path))
    .sort();
}
