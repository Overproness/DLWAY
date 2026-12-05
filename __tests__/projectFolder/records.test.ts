// A project's records travel in its folder (lib/projectFolder/records.ts): one app writes them, another loads them.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { get as idbGet, put as idbPut } from "@/lib/idb/db";
import { openStudioDb, resetStudioDbHandle } from "@/lib/idb/schema";
import { loadFolderRecords, writeFolderRecords, type Seen, type SeenStore } from "@/lib/projectFolder/records";
import { onProjectWrite } from "@/lib/projectFolder/watch";
import { asHandle, FakeDirectory } from "../helpers/fakeFolder";

/** One app: its own database, its own storage for dataset files, its own memory of folders. */
function app() {
  const factory = new IDBFactory();
  const blobs = new FakeDirectory("app-blobs");
  const memory = new Map<string, Seen>();
  const seen: SeenStore = { get: (id) => memory.get(id) ?? null, set: (id, value) => void memory.set(id, value) };
  return {
    blobs,
    options: { appBlobs: async () => asHandle(blobs), seen },
    use() {
      globalThis.indexedDB = factory;
      resetStudioDbHandle();
      return openStudioDb();
    },
  };
}

const PROJECT = "adult-1";

async function makeProject(db: IDBDatabase, blobs: FakeDirectory) {
  await idbPut(db, "projects", { id: PROJECT, name: "adult", updatedAt: 1, assets: { m: { id: "m", type: "modelGraph" } } });
  await idbPut(db, "datasets", { id: "ds1", projectId: PROJECT, name: "adult.csv", createdAt: new Date(5) });
  await idbPut(db, "versions", { id: "v1", projectId: PROJECT, datasetId: "ds1", versionNumber: 1, treeId: "t1" });
  await idbPut(db, "trees", { treeId: "t1", path: "adult.csv", parentPath: "", nameLower: "adult.csv", blob: { hash: "h1" } });
  await idbPut(db, "blobs", { projectId: PROJECT, hash: "h1", opfsKey: "key-1", size: 3, refCount: 1 });
  await idbPut(db, "kv", { key: `activityLog:${PROJECT}`, value: [1] });
  await idbPut(db, "kv", { key: "huggingface.token", projectId: PROJECT, value: "secret" });
  await blobs.putBytes("key-1", new Uint8Array([1, 2, 3]));
}

describe("a project's records in its folder", () => {
  let web: ReturnType<typeof app>;
  let desktop: ReturnType<typeof app>;
  let folder: FakeDirectory;

  beforeEach(async () => {
    web = app();
    desktop = app();
    folder = new FakeDirectory("adult");
    await makeProject(await web.use(), web.blobs);
    expect((await writeFolderRecords(asHandle(folder), PROJECT, "web", web.options)).status).toBe("written");
  });

  it("opens in another app with its datasets, model and dataset files, and without secrets", async () => {
    const db = await desktop.use();
    const result = await loadFolderRecords(asHandle(folder), desktop.options);
    expect(result).toMatchObject({ status: "loaded", projectId: PROJECT, writer: "web", missingFiles: 0 });
    expect(await idbGet<{ assets: object }>(db, "projects", PROJECT)).toMatchObject({ name: "adult", assets: { m: { type: "modelGraph" } } });
    expect((await idbGet<{ createdAt: Date }>(db, "datasets", "ds1"))?.createdAt).toEqual(new Date(5));
    expect(await idbGet(db, "trees", ["t1", "adult.csv"])).toBeTruthy();
    expect(await desktop.blobs.readBytes("key-1")).toEqual(new Uint8Array([1, 2, 3]));
    expect(await folder.readBytes(`.dlway/store/projects/${PROJECT}/blobs/key-1`)).toEqual(new Uint8Array([1, 2, 3]));
    expect(await folder.read(".dlway/records.json")).not.toContain("huggingface");
    // Dataset copies and records are kept out of Git.
    expect((await folder.read(".dlway/.gitignore"))!.split("\n")).toEqual(expect.arrayContaining(["store/", "records.json"]));
  });

  it("brings the other app's changes back, and loads each write only once", async () => {
    let db = await desktop.use();
    await loadFolderRecords(asHandle(folder), desktop.options);
    expect((await loadFolderRecords(asHandle(folder), desktop.options)).status).toBe("current");
    await idbPut(db, "projects", { id: PROJECT, name: "adult", updatedAt: 2, assets: { m: { id: "m", type: "modelGraph" }, run: { id: "run", type: "trainingRun" } } });
    expect((await writeFolderRecords(asHandle(folder), PROJECT, "desktop", desktop.options)).status).toBe("written");
    expect((await writeFolderRecords(asHandle(folder), PROJECT, "desktop", desktop.options)).status).toBe("unchanged");

    db = await web.use();
    expect((await loadFolderRecords(asHandle(folder), { ...web.options, keepLocalChanges: true })).status).toBe("loaded");
    expect(Object.keys((await idbGet<{ assets: object }>(db, "projects", PROJECT))!.assets)).toEqual(["m", "run"]);
  });

  it("never overwrites a write it has not seen, and keeps a copy that changed too", async () => {
    let db = await desktop.use();
    await loadFolderRecords(asHandle(folder), desktop.options);
    await idbPut(db, "datasets", { id: "ds2", projectId: PROJECT, name: "from desktop" });
    await writeFolderRecords(asHandle(folder), PROJECT, "desktop", desktop.options);

    db = await web.use();
    await idbPut(db, "datasets", { id: "ds3", projectId: PROJECT, name: "from web" });
    expect((await writeFolderRecords(asHandle(folder), PROJECT, "web", web.options)).status).toBe("changed-elsewhere");
    expect((await loadFolderRecords(asHandle(folder), { ...web.options, keepLocalChanges: true })).status).toBe("local-changes");
    expect(await idbGet(db, "datasets", "ds3")).toBeTruthy();
    // Opening the folder takes its version.
    expect((await loadFolderRecords(asHandle(folder), web.options)).status).toBe("loaded");
    expect(await idbGet(db, "datasets", "ds2")).toBeTruthy();
    expect(await idbGet(db, "datasets", "ds3")).toBeUndefined();
  });

  it("hears a write that never touches the project record, so the folder can follow it", async () => {
    const db = await web.use();
    let heard = 0;
    const stop = onProjectWrite(() => void (heard += 1));
    await idbPut(db, "recipes", { id: "r1", projectId: PROJECT, steps: [] });
    expect(heard).toBe(1);
    stop();
    await idbPut(db, "recipes", { id: "r2", projectId: PROJECT, steps: [] });
    expect(heard).toBe(1);
  });

  it("takes only the project's own rows, and never replaces another project's", async () => {
    const db = await desktop.use();
    await idbPut(db, "datasets", { id: "ds1", projectId: "someone-else", name: "mine" });
    await idbPut(db, "projects", { id: "someone-else", name: "mine" });
    const file = JSON.parse((await folder.read(".dlway/records.json"))!);
    file.rows.push({ store: "projects", value: JSON.stringify({ id: "someone-else", name: "taken over" }) });
    file.rows.push({ store: "kv", value: JSON.stringify({ key: "huggingface.token", value: "planted" }) });
    await folder.put(".dlway/records.json", JSON.stringify(file));

    expect((await loadFolderRecords(asHandle(folder), desktop.options)).status).toBe("loaded");
    expect(await idbGet(db, "datasets", "ds1")).toMatchObject({ projectId: "someone-else" });
    expect(await idbGet(db, "projects", "someone-else")).toMatchObject({ name: "mine" });
    expect(await idbGet(db, "kv", "huggingface.token")).toBeUndefined();
  });

  it("leaves the Desktop's own writes to its own records, and says when a folder holds none", async () => {
    const db = await desktop.use();
    await loadFolderRecords(asHandle(folder), desktop.options);
    await idbPut(db, "datasets", { id: "ds2", projectId: PROJECT, name: "from desktop" });
    expect((await writeFolderRecords(asHandle(folder), PROJECT, "desktop", desktop.options)).status).toBe("written");
    const other = app();
    await other.use();
    expect((await loadFolderRecords(asHandle(folder), { ...other.options, from: ["web"] })).status).toBe("other-writer");
    expect((await loadFolderRecords(asHandle(new FakeDirectory("empty")), other.options)).status).toBe("none");
  });
});
