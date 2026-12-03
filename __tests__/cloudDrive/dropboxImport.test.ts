// Importing from Dropbox, end to end: a fake Dropbox, the real provider, the real resumable download manager, the real OPFS and IndexedDB shims, the real dataset store and folder ingest.
// What is checked is what a person would find: a dataset with the layout of the folder they ticked, where it came from, no token anywhere it should not be, a download that carries on
// after the sign-in ran out and waits when Dropbox says to slow down, a refusal when a file changes under the reader, and a pull that fetches only what changed.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { text } from "../helpers/fakeDrive";
import { FakeDropbox } from "../helpers/fakeDropbox";
import type { DriveImportItem, DriveImportJobInput } from "@/lib/cloudDrive/importJob";
import type { DriveError } from "@/lib/cloudDrive/types";

const PROJECT = "proj-dropbox";
const ACCOUNT = "dropbox:dbid:AAA111";

async function fresh() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("@/lib/project-store");
  const { useDatasetStore } = await import("@/lib/dataHub/store/datasetStore");
  const { ingestFolderAsDataset } = await import("@/lib/dataHub/ingestFolderDataset");
  const { runDriveImport } = await import("@/lib/cloudDrive/importJob");
  const { createDropboxProvider } = await import("@/lib/cloudDrive/dropbox/provider");
  const { createRequestPacer } = await import("@/lib/cloudDrive/requestPacer");
  const selection = await import("@/lib/cloudDrive/selection");
  const updates = await import("@/lib/cloudDrive/updates");
  const { DriveError } = await import("@/lib/cloudDrive/types");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId(PROJECT);
  await useDatasetStore.getState().load(PROJECT);
  return { projectStore, useDatasetStore, ingestFolderAsDataset, runDriveImport, createDropboxProvider, createRequestPacer, selection, updates, DriveError };
}
type Env = Awaited<ReturnType<typeof fresh>>;

function makeCtx(id = `job-${Math.random().toString(36).slice(2)}`) {
  const logs: string[] = [];
  const reports: Record<string, unknown>[] = [];
  return { ctx: { job: { id } as never, signal: new AbortController().signal, report: (p: Record<string, unknown>) => void reports.push(p), log: (_level: string, message: string) => void logs.push(message) }, logs, reports, id };
}

const provider = (env: Env, dropbox: FakeDropbox, extra: Partial<Parameters<Env["createDropboxProvider"]>[0]> = {}) =>
  env.createDropboxProvider({ fetchImpl: dropbox.fetch, sleep: async () => {}, token: async () => dropbox.token, pacer: env.createRequestPacer({ maxConcurrent: 8, minGapMs: 0 }), ...extra });

const itemFor = (dropbox: FakeDropbox, id: string, path?: string): DriveImportItem => {
  const file = dropbox.files.get(id)!;
  return { id, name: file.name, path: path ?? file.name, size: file.bytes.length, revision: file.rev };
};
const importInput = (items: DriveImportItem[], extra: Partial<DriveImportJobInput> = {}): DriveImportJobInput => ({ driveImport: true, provider: "dropbox", accountId: ACCOUNT, accountLabel: "a@example.com", datasetName: "picked", layout: items.length > 1 ? "folder" : "single", items, ...extra });

const addAsDataset = (env: Env) =>
  vi.fn(async (file: File) => {
    const made = await env.ingestFolderAsDataset(PROJECT, file.name, [{ file, relativePath: file.name }]);
    return { id: made.datasetId, datasetIds: [made.datasetId] };
  });
const deps = (env: Env, drive: ReturnType<typeof provider>, extra: object = {}) => ({ projectId: PROJECT, addFile: addAsDataset(env), ingestFolder: env.ingestFolderAsDataset, provider: drive, sleep: async () => {}, freeBytes: async () => null, ...extra });
const versionOf = (env: Env, datasetId: string) => {
  const state = env.useDatasetStore.getState();
  return { dataset: state.datasets[datasetId], version: state.versions[state.datasets[datasetId].currentVersionId] };
};
const downloads = (dropbox: FakeDropbox) => dropbox.requests.filter((r) => r.url.pathname === "/2/files/download");

function cocoFolder(dropbox: FakeDropbox) {
  dropbox.put({ id: "id:other", name: "elsewhere.csv", bytes: text("x\n1\n") });
  dropbox.put({ id: "id:coco", name: "coco", folder: true });
  dropbox.put({ id: "id:train", name: "train", folder: true, parent: "id:coco" });
  dropbox.put({ id: "id:a", name: "a.jpg", parent: "id:coco", bytes: text("aaaa") });
  dropbox.put({ id: "id:c", name: "c.jpg", parent: "id:train", bytes: text("cccccc") });
}

describe("importing from Dropbox", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(async () => {
    const { setActiveProjectId } = await import("@/lib/project-store");
    setActiveProjectId(null);
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("makes one dataset of a ticked folder, keeping its layout, and records where it came from with no token anywhere", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    cocoFolder(dropbox);
    const drive = provider(env, dropbox);
    // what the screen does: list the folder, mark each file with the folder's name, and plan the job
    const files = await drive.listFolder!(ACCOUNT, { id: "id:coco" });
    const picked = files.map((f) => env.selection.toPicked(f, "coco"));
    const [input] = env.selection.toImportInputs(picked, { provider: "dropbox", account: { id: ACCOUNT, label: "a@example.com" }, layout: "folder", datasetName: "coco", folders: [{ id: "id:coco", path: "coco/" }] });
    const { ctx, logs, reports } = makeCtx();

    const result = await env.runDriveImport(ctx as never, input, deps(env, drive));

    const { dataset, version } = versionOf(env, result.datasetId);
    expect(dataset.origin).toBe("cloud_drive");
    expect(version.driveRef).toMatchObject({ provider: "dropbox", accountId: ACCOUNT, accountLabel: "a@example.com", layout: "folder", mode: "import", folders: [{ id: "id:coco", path: "" }] });
    expect(version.driveRef!.items.map((i) => [i.id, i.path, i.revision]).sort()).toEqual([
      ["id:a", "a.jpg", "015a"],
      ["id:c", "train/c.jpg", "015a"],
    ]);
    const assets = await env.useDatasetStore.getState().listAllAssets(version.treeId);
    expect(assets.filter((a) => a.kind === "file").map((a) => a.path).sort()).toEqual(["a.jpg", "train/c.jpg"]);

    // only Dropbox was asked, the files were read by id, and the token travelled in the Authorization header alone
    expect([...new Set(dropbox.requests.map((r) => r.url.origin))].sort()).toEqual(["https://api.dropboxapi.com", "https://content.dropboxapi.com"]);
    expect(dropbox.requests.every((r) => !r.url.href.includes(dropbox.token) && !r.url.search)).toBe(true);
    expect(downloads(dropbox).map((r) => JSON.parse(r.headers.get("dropbox-api-arg")!).path).sort()).toEqual(["id:a", "id:c"]);
    expect(JSON.stringify({ reports, logs, input, version })).not.toContain(dropbox.token);
    expect(logs.at(-1)).toMatch(/Imported 2 files from Dropbox/);
  });

  it("imports a single file through the ordinary single-file path", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:sales", name: "sales.csv", bytes: text("id,amount\n1,10\n2,20\n"), rev: "015f" });
    const addFile = vi.fn(async (file: File) => {
      expect(file.name).toBe("sales.csv");
      const made = await env.ingestFolderAsDataset(PROJECT, file.name, [{ file, relativePath: file.name }]);
      return { id: made.datasetId };
    });
    const result = await env.runDriveImport(makeCtx().ctx as never, importInput([itemFor(dropbox, "id:sales")]), deps(env, provider(env, dropbox), { addFile }));
    expect(addFile).toHaveBeenCalledTimes(1);
    expect(versionOf(env, result.datasetId).version.driveRef!.items[0]).toMatchObject({ id: "id:sales", path: "sales.csv", revision: "015f", size: 20 });
  });

  it("carries on where it stopped after the sign-in runs out half way and the person signs in again", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    const bytes = Uint8Array.from({ length: 400_000 }, (_, i) => (i * 31) % 251);
    dropbox.put({ id: "id:big", name: "big.bin", bytes });
    // parts of 128 KB, as when a speed limit is set
    localStorage.setItem("dlway:download-limit", String(64 * 1024));
    let valid = true;
    const stopping = provider(env, dropbox, {
      fetchImpl: async (input, init) => {
        const response = await dropbox.fetch(input, init);
        // the sign-in stops working after the second part
        if (downloads(dropbox).length === 2) valid = false;
        return response;
      },
      token: async (accountId) => {
        if (!valid) throw new env.DriveError("auth", "Your Dropbox sign-in has expired.", { reauth: { provider: "dropbox", accountId } });
        return dropbox.token;
      },
    });
    const { ctx, id } = makeCtx("job-resume");
    const input = importInput([itemFor(dropbox, "id:big")]);

    const error = (await env.runDriveImport(ctx as never, input, deps(env, stopping)).catch((e) => e)) as DriveError;
    expect(error.kind).toBe("auth");
    expect(error.reauth).toEqual({ provider: "dropbox", accountId: ACCOUNT });
    expect(downloads(dropbox).map((r) => r.headers.get("range"))).toEqual(["bytes=0-131071", "bytes=131072-262143"]);

    // signed in again: the job is retried with the same id and starts at the third part
    valid = true;
    dropbox.requests.length = 0;
    const result = await env.runDriveImport(makeCtx(id).ctx as never, input, deps(env, provider(env, dropbox)));
    expect(downloads(dropbox).map((r) => r.headers.get("range"))).toEqual(["bytes=262144-393215", expect.any(String)]);
    expect(versionOf(env, result.datasetId).version.driveRef!.items[0].size).toBe(bytes.length);
  });

  it("waits out Dropbox asking to slow down in the middle of a download", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:sales", name: "sales.csv", bytes: text("a\n1\n") });
    const sleeps: number[] = [];
    const drive = provider(env, dropbox, {
      fetchImpl: async (input, init) => {
        // the first request for the file's bytes is turned away
        if (new URL(String(input)).pathname === "/2/files/download" && downloads(dropbox).length === 0) dropbox.rateLimit = 1;
        return dropbox.fetch(input, init);
      },
    });
    const result = await env.runDriveImport(makeCtx().ctx as never, importInput([itemFor(dropbox, "id:sales")]), deps(env, drive, { sleep: async (ms: number) => void sleeps.push(ms) }));
    expect(versionOf(env, result.datasetId).version.driveRef!.items).toHaveLength(1);
    expect(downloads(dropbox).length).toBeGreaterThanOrEqual(2);
    // it waited the 2 seconds Dropbox asked for, not less
    expect(sleeps.some((ms) => ms >= 2000)).toBe(true);
  });

  it("refuses a file that changed while it was being read, and makes no dataset", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    const file = dropbox.put({ id: "id:moves", name: "moves.csv", bytes: text("a\n1\n") });
    const drive = provider(env, dropbox, {
      fetchImpl: async (input, init) => {
        const response = await dropbox.fetch(input, init);
        // the file is edited right after its bytes are sent
        if (new URL(String(input)).pathname === "/2/files/download") file.rev = "015b";
        return response;
      },
    });
    await expect(env.runDriveImport(makeCtx().ctx as never, importInput([itemFor(dropbox, "id:moves")]), deps(env, drive))).rejects.toMatchObject({ kind: "changed" });
    expect(Object.keys(env.useDatasetStore.getState().datasets)).toEqual([]);
  });

  it("stops before downloading a file Dropbox won't hand over, or when there is no room", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:paper", name: "notes.paper", downloadable: false });
    await expect(env.runDriveImport(makeCtx().ctx as never, importInput([itemFor(dropbox, "id:paper")]), deps(env, provider(env, dropbox)))).rejects.toMatchObject({ kind: "cannot-download" });
    expect(downloads(dropbox)).toHaveLength(0);

    dropbox.put({ id: "id:heavy", name: "heavy.csv", bytes: text("x".repeat(1000)) });
    await expect(env.runDriveImport(makeCtx().ctx as never, importInput([itemFor(dropbox, "id:heavy")]), deps(env, provider(env, dropbox), { freeBytes: async () => 100 }))).rejects.toThrow(/free in this browser/);
  });

  it("says the file is gone when it was deleted since it was picked", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:gone", name: "gone.csv", bytes: text("a") });
    const input = importInput([itemFor(dropbox, "id:gone")]);
    dropbox.files.delete("id:gone");
    await expect(env.runDriveImport(makeCtx().ctx as never, input, deps(env, provider(env, dropbox)))).rejects.toMatchObject({ kind: "not-found" });
  });
});

describe("keeping a Dropbox dataset current", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(async () => {
    const { setActiveProjectId } = await import("@/lib/project-store");
    setActiveProjectId(null);
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("sees a changed file, a new file in the folder and a removed one, and pulls only what changed into a new version", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    cocoFolder(dropbox);
    dropbox.put({ id: "id:d", name: "d.jpg", parent: "id:coco", bytes: text("dd") });
    const drive = provider(env, dropbox);
    const files = await drive.listFolder!(ACCOUNT, { id: "id:coco" });
    const [input] = env.selection.toImportInputs(
      files.map((f) => env.selection.toPicked(f, "coco")),
      { provider: "dropbox", account: { id: ACCOUNT, label: "a@example.com" }, layout: "folder", datasetName: "coco", folders: [{ id: "id:coco", path: "coco/" }] },
    );
    const made = await env.runDriveImport(makeCtx().ctx as never, input, deps(env, drive));
    const { dataset, version } = versionOf(env, made.datasetId);

    const unchanged = await env.updates.checkDrive(version.driveRef!, { provider: drive });
    expect(env.updates.hasDriveChanges(unchanged)).toBe(false);
    expect(env.updates.describeDriveDiff(unchanged, "dropbox")).toBe("Up to date with Dropbox.");

    // a.jpg is edited, e.jpg is added to the folder, d.jpg is deleted
    Object.assign(dropbox.files.get("id:a")!, { bytes: text("aaaaaaaa"), rev: "015b" });
    dropbox.put({ id: "id:e", name: "e.jpg", parent: "id:train", bytes: text("e") });
    dropbox.files.delete("id:d");
    const diff = await env.updates.checkDrive(version.driveRef!, { provider: drive });
    expect(diff.changed.map((i) => i.path)).toEqual(["a.jpg"]);
    expect(diff.added.map((i) => i.path)).toEqual(["train/e.jpg"]);
    expect(diff.removed.map((i) => i.path)).toEqual(["d.jpg"]);
    expect(env.updates.describeDriveDiff(diff, "dropbox")).toBe("1 changed, 1 new, 1 removed in Dropbox since this version.");

    dropbox.requests.length = 0;
    const pulled = await env.updates.runDrivePull(makeCtx().ctx as never, { drivePull: true, datasetId: dataset.id, versionId: version.id, provider: "dropbox", accountId: ACCOUNT }, { projectId: PROJECT, provider: drive, sleep: async () => {}, freeBytes: async () => null });
    expect(pulled.versionId).not.toBe(version.id);
    const next = versionOf(env, dataset.id).version;
    expect(next.label).toBe("pulled from Dropbox: 1 changed, 1 added, 1 removed");
    expect(next.driveRef!.items.map((i) => i.path).sort()).toEqual(["a.jpg", "train/c.jpg", "train/e.jpg"]);
    expect(next.driveRef!.items.find((i) => i.id === "id:a")!.revision).toBe("015b");
    // only the changed and the new file's bytes were read
    expect(downloads(dropbox).map((r) => JSON.parse(r.headers.get("dropbox-api-arg")!).path).sort()).toEqual(["id:a", "id:e"]);
  });

  it("stays quiet about a file whose revision is the one it was imported at", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:sales", name: "sales.csv", bytes: text("a\n1\n") });
    const drive = provider(env, dropbox);
    const made = await env.runDriveImport(makeCtx().ctx as never, importInput([itemFor(dropbox, "id:sales")]), deps(env, drive));
    const { version } = versionOf(env, made.datasetId);
    expect(env.updates.hasDriveChanges(await env.updates.checkDrive(version.driveRef!, { provider: drive }))).toBe(false);
    // a file moved to another folder is the same file: Dropbox ids don't change with the path
    dropbox.put({ id: "id:newdir", name: "archive", folder: true });
    dropbox.files.get("id:sales")!.parent = "id:newdir";
    expect(env.updates.hasDriveChanges(await env.updates.checkDrive(version.driveRef!, { provider: drive }))).toBe(false);
  });
});

describe("the pipeline step that follows a Dropbox file", () => {
  it("accepts Dropbox in its settings", async () => {
    const { refreshDriveAdapter } = await import("@/lib/pipelines/adapters/refreshDriveAdapter");
    const result = await refreshDriveAdapter.validate({ projectId: "p", provider: "dropbox", accountId: ACCOUNT, fileId: "id:sales", fileName: "sales.csv" });
    expect(result.ok).toBe(true);
    expect((await refreshDriveAdapter.validate({ projectId: "p", provider: "box" as never, accountId: ACCOUNT, fileId: "x", fileName: "x" })).ok).toBe(false);
  });
});
