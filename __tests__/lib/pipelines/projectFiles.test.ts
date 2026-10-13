// Where a code step's "import a script" reads the project's files: the open Code editor (edits not saved yet included,
// and reported) when it has this project open, otherwise the persisted session copy.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";

async function freshEnv() {
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const workspace = await import("../../../lib/workspace-store");
  const files = await import("../../../lib/pipelines/code/projectFiles");
  return { projectStore, workspace, files };
}

const SESSION = [{ id: "proj-1", projectName: "p", fileContents: { "saved.js": "return data;", "helpers/util.js": "module.exports = 1;", "notes.md": "text" }, updatedAt: 1 }];

describe("reading the project's files for a code step", () => {
  beforeEach(() => {
    installLocalStorageShim();
    localStorage.setItem("studio:projects", JSON.stringify(SESSION));
  });
  afterEach(() => uninstallLocalStorageShim());

  it("reads the open editor's files, with unsaved edits, when it has this project open", async () => {
    const env = await freshEnv();
    env.projectStore.setActiveProjectId("proj-1");
    env.workspace.publishWorkspace({
      projectOpened: true,
      files: { "a.js": "edited but not saved", "b.js": "unchanged", "new.js": "created, never saved" },
      originals: { "a.js": "as saved", "b.js": "unchanged" },
    });
    const read = env.files.readProjectFilesNow("proj-1");
    expect(read.source).toBe("editor");
    expect(read.contents["a.js"]).toBe("edited but not saved");
    expect([...read.unsaved].sort()).toEqual(["a.js", "new.js"]); // an edited file, and one that was never saved
    expect(env.files.listProjectScripts("proj-1", "javascript")).toEqual(["a.js", "b.js", "new.js"]);
  });

  it("reads the persisted session when the editor has another project open, or none", async () => {
    const env = await freshEnv();
    env.projectStore.setActiveProjectId("proj-2");
    env.workspace.publishWorkspace({ projectOpened: true, files: { "other.js": "x" }, originals: { "other.js": "x" } });
    const read = env.files.readProjectFilesNow("proj-1");
    expect(read.source).toBe("session");
    expect(Object.keys(read.contents).sort()).toEqual(["helpers/util.js", "notes.md", "saved.js"]);
    expect(read.unsaved.size).toBe(0);

    env.workspace.publishWorkspace({ projectOpened: false, files: {}, originals: {} });
    env.projectStore.setActiveProjectId("proj-1");
    expect(env.files.readProjectFilesNow("proj-1").source).toBe("session");
  });

  it("falls back to the session when the open editor has no files", async () => {
    const env = await freshEnv();
    env.projectStore.setActiveProjectId("proj-1");
    env.workspace.publishWorkspace({ projectOpened: true, files: {}, originals: {} });
    expect(env.files.readProjectFilesNow("proj-1").source).toBe("session");
  });

  it("lists only the scripts a step of that language can run, leaving out generated and dependency folders", async () => {
    const env = await freshEnv();
    env.projectStore.setActiveProjectId("proj-1");
    env.workspace.publishWorkspace({
      projectOpened: true,
      files: { "a.js": "", "b.ts": "", "c.py": "", "node_modules/x/index.js": "", ".dlway/y.js": "", "sub/d.mjs": "", "e.md": "" },
      originals: {},
    });
    expect(env.files.listProjectScripts("proj-1", "javascript")).toEqual(["a.js", "b.ts", "sub/d.mjs"]);
    expect(env.files.listProjectScripts("proj-1", "python")).toEqual(["c.py"]);
  });
});
