import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { resetStudioDbHandle, openStudioDb } from "../../lib/idb/schema";
import { getAll } from "../../lib/idb/db";
import { migrateProjectsFromLocalStorage } from "../../lib/idb/migrateProjectsFromLocalStorage";

function freshFakeIdb() {
  // Each test gets an isolated IndexedDB instance so migrations don't bleed across tests.
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  resetStudioDbHandle();
}

function seedManifest(projectId: string, project: Record<string, unknown>) {
  localStorage.setItem(`studio:projectManifest:${projectId}`, JSON.stringify(project));
}

describe("migrateProjectsFromLocalStorage", () => {
  beforeEach(() => {
    installLocalStorageShim();
    freshFakeIdb();
  });

  afterEach(() => {
    uninstallLocalStorageShim();
  });

  it("no-ops when there is nothing to migrate, and marks migration done", async () => {
    const result = await migrateProjectsFromLocalStorage();
    expect(result).toEqual({ ran: true, projectCount: 0, assetCount: 0, at: expect.any(Number) });

    const second = await migrateProjectsFromLocalStorage();
    expect(second.ran).toBe(false);
  });

  it("migrates a project with assets into IDB and mirrors assets with a projectId", async () => {
    seedManifest("proj-1", {
      id: "proj-1",
      name: "My Project",
      schemaVersion: 1,
      assets: {
        "dataset-a": { id: "dataset-a", type: "dataset", name: "A", createdAt: 1, updatedAt: 1, version: 1, status: "ready", module: "dataHub", inputs: [], outputs: [], metadata: {} },
        "dataset-b": { id: "dataset-b", type: "dataset", name: "B", createdAt: 1, updatedAt: 1, version: 1, status: "ready", module: "dataHub", inputs: [], outputs: [], metadata: {} },
      },
    });

    const result = await migrateProjectsFromLocalStorage();
    expect(result.ran).toBe(true);
    expect(result.projectCount).toBe(1);
    expect(result.assetCount).toBe(2);

    const db = await openStudioDb();
    const projects = await getAll<{ id: string; name: string }>(db, "projects");
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({ id: "proj-1", name: "My Project" });

    const assets = await getAll<{ id: string; projectId: string }>(db, "assets");
    expect(assets.map((a) => a.id).sort()).toEqual(["dataset-a", "dataset-b"]);
    expect(assets.every((a) => a.projectId === "proj-1")).toBe(true);
  });

  it("renames migrated localStorage keys to .bak rather than deleting them", async () => {
    seedManifest("proj-1", { id: "proj-1", name: "P", assets: {} });
    await migrateProjectsFromLocalStorage();

    expect(localStorage.getItem("studio:projectManifest:proj-1")).toBeNull();
    const backup = localStorage.getItem("studio:projectManifest:proj-1.bak");
    expect(backup).not.toBeNull();
    expect(JSON.parse(backup!)).toMatchObject({ id: "proj-1", name: "P" });
  });

  it("migrates a project that has a manifest but no assets object", async () => {
    seedManifest("proj-bare", { id: "proj-bare", name: "Bare" });
    const result = await migrateProjectsFromLocalStorage();
    expect(result.projectCount).toBe(1);
    expect(result.assetCount).toBe(0);
  });

  it("skips a malformed manifest entry without aborting the whole migration", async () => {
    localStorage.setItem("studio:projectManifest:broken", "{not json");
    seedManifest("proj-ok", { id: "proj-ok", name: "OK", assets: {} });

    const result = await migrateProjectsFromLocalStorage();
    expect(result.projectCount).toBe(1);

    const db = await openStudioDb();
    const projects = await getAll<{ id: string }>(db, "projects");
    expect(projects.map((p) => p.id)).toEqual(["proj-ok"]);
  });

  it("migrates multiple projects in one pass", async () => {
    seedManifest("proj-1", { id: "proj-1", name: "One", assets: {} });
    seedManifest("proj-2", { id: "proj-2", name: "Two", assets: {} });

    const result = await migrateProjectsFromLocalStorage();
    expect(result.projectCount).toBe(2);

    const db = await openStudioDb();
    const projects = await getAll<{ id: string }>(db, "projects");
    expect(projects.map((p) => p.id).sort()).toEqual(["proj-1", "proj-2"]);
  });
});
