// What happens to a person's work around leaving a project, closing the tab, and reopening later:
// edits still waiting out a debounce are written, and no project drops out of the Projects list.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "./helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "./helpers/opfsShim";

/** `fresh` starts with empty browser storage; otherwise the modules are reloaded over what is already
 *  stored, which is what reopening the Studio in the same browser is. */
async function boot(fresh: boolean) {
  if (fresh) (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const store = await import("../lib/project-store");
  await store.initProjectStore();
  return store;
}

const session = (n: number) => ({
  id: `project-${n}`,
  projectName: `Project ${n}`,
  fileTree: [],
  fileContents: { "main.py": `print(${n})` },
  openTabs: ["main.py"],
  activeFile: "main.py",
  expandedFolders: [],
  // Later numbers are more recent.
  updatedAt: 1_700_000_000_000 + n * 1000,
});

async function assetIdsStoredFor(projectId: string): Promise<string[]> {
  const { openStudioDb } = await import("../lib/idb/schema");
  const { getAllByIndex } = await import("../lib/idb/db");
  const db = await openStudioDb();
  return (await getAllByIndex<{ id: string }>(db, "assets", "by_project", projectId)).map((row) => row.id);
}

describe("leaving a project", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("writes a change that is still waiting its turn as soon as the page is hidden", async () => {
    const store = await boot(true);
    store.setActiveProjectId("p1");
    store.upsertAsset({ type: "dataset", name: "iris", status: "ready", module: "dataHub", metadata: {} }, "p1");
    // The ordinary write waits 250 ms. Hiding the page must not.
    window.dispatchEvent(new Event("pagehide"));
    await vi.waitFor(async () => expect(await assetIdsStoredFor("p1")).toHaveLength(1), { timeout: 200, interval: 5 });
  });

  it("writes the project being left as another one is opened", async () => {
    const store = await boot(true);
    store.setActiveProjectId("p1");
    store.upsertAsset({ type: "dataset", name: "iris", status: "ready", module: "dataHub", metadata: {} }, "p1");
    store.setActiveProjectId("p2");
    await vi.waitFor(async () => expect(await assetIdsStoredFor("p1")).toHaveLength(1), { timeout: 200, interval: 5 });
  });
});

describe("the Projects list", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("keeps every project after a reload, including the ones past the 20 the quick index holds", async () => {
    const store = await boot(true);
    for (let n = 1; n <= 22; n++) store.upsertProject(session(n));
    await store.flushPendingProjectWrites();
    // The localStorage index is capped; this is what used to be all there was.
    expect(JSON.parse(localStorage.getItem("studio:projects")!)).toHaveLength(20);

    const reopened = await boot(false);
    const listed = reopened.loadSavedProjects();
    expect(listed).toHaveLength(22);
    const oldest = listed.find((project) => project.id === "project-1");
    expect(oldest?.fileContents["main.py"]).toBe("print(1)");
    // Most recent first.
    expect(listed[0].id).toBe("project-22");
  });

  it("gives projects saved before the IndexedDB copy existed a copy of their own on the first start after the update", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    // What an earlier version left behind: the localStorage list, and nothing in IndexedDB.
    localStorage.setItem("studio:projects", JSON.stringify([session(2), session(1)]));
    const store = await boot(false);
    expect(store.loadSavedProjects().map((project) => project.id)).toEqual(["project-2", "project-1"]);
    await store.flushPendingProjectWrites();

    localStorage.clear(); // e.g. the browser clears site data it considers unimportant, or refuses the next write
    const reopened = await boot(false);
    expect(reopened.loadSavedProjects().map((project) => project.id).sort()).toEqual(["project-1", "project-2"]);
    expect(reopened.loadSavedProjects().find((project) => project.id === "project-1")?.fileContents["main.py"]).toBe("print(1)");
  });

  it("still lists projects when the browser refused or lost the localStorage copy", async () => {
    const store = await boot(true);
    for (let n = 1; n <= 3; n++) store.upsertProject(session(n));
    await store.flushPendingProjectWrites();
    localStorage.clear();

    const reopened = await boot(false);
    expect(reopened.loadSavedProjects().map((project) => project.id).sort()).toEqual(["project-1", "project-2", "project-3"]);
  });

  it("keeps a rename of a project that had fallen off the quick index", async () => {
    const store = await boot(true);
    for (let n = 1; n <= 22; n++) store.upsertProject(session(n));
    await store.flushPendingProjectWrites();

    const reopened = await boot(false);
    expect(reopened.renameProject("project-1", "Renamed")?.projectName).toBe("Renamed");
    await reopened.flushPendingProjectWrites();

    const again = await boot(false);
    expect(again.loadSavedProjects().find((project) => project.id === "project-1")?.projectName).toBe("Renamed");
  });

  it("does not bring a deleted project back", async () => {
    const store = await boot(true);
    for (let n = 1; n <= 3; n++) store.upsertProject(session(n));
    await store.flushPendingProjectWrites();
    await store.deleteProject("project-2");

    const reopened = await boot(false);
    expect(reopened.loadSavedProjects().map((project) => project.id).sort()).toEqual(["project-1", "project-3"]);
  });
});
