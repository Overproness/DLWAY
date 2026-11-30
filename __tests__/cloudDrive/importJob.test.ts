// The drive import, check and pull, end to end: fake Google Drive and Graph servers, the real providers, the real resumable download manager, the real OPFS and IndexedDB shims, the real
// dataset store and folder ingest. What is checked is what a person would find: a dataset with the layout of what they picked, where it came from, no token anywhere it should not be, a
// retry that carries on after a sign-in ran out, a refusal when a file changes under the reader, and a pull that downloads only what changed.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { FakeGoogleDrive, FakeGraph, sha256, text } from "../helpers/fakeDrive";
import type { DriveImportItem, DriveImportJobInput } from "@/lib/cloudDrive/importJob";
import type { DriveError } from "@/lib/cloudDrive/types";

const PROJECT = "proj-drive";
const GOOGLE = "google:p1";
const MS = "microsoft:m1";
const SHEET = "application/vnd.google-apps.spreadsheet";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function fresh() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("@/lib/project-store");
  const { useDatasetStore } = await import("@/lib/dataHub/store/datasetStore");
  const { ingestFolderAsDataset } = await import("@/lib/dataHub/ingestFolderDataset");
  const { runDriveImport } = await import("@/lib/cloudDrive/importJob");
  const { createGoogleProvider } = await import("@/lib/cloudDrive/google/provider");
  const { createMicrosoftProvider } = await import("@/lib/cloudDrive/microsoft/provider");
  const updates = await import("@/lib/cloudDrive/updates");
  const review = await import("@/lib/cloudDrive/reviewDownload");
  const { DriveError } = await import("@/lib/cloudDrive/types");
  const bundleFormat = await import("@/lib/dataHub/bundle/format");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId(PROJECT);
  await useDatasetStore.getState().load(PROJECT);
  return { projectStore, useDatasetStore, ingestFolderAsDataset, runDriveImport, createGoogleProvider, createMicrosoftProvider, updates, review, DriveError, bundleFormat };
}

type Env = Awaited<ReturnType<typeof fresh>>;

function makeCtx(id = `job-${Math.random().toString(36).slice(2)}`, signal = new AbortController().signal) {
  const reports: Record<string, unknown>[] = [];
  const logs: string[] = [];
  return { ctx: { job: { id } as never, signal, report: (p: Record<string, unknown>) => void reports.push(p), log: (_level: string, message: string) => void logs.push(message) }, reports, logs, id };
}

const itemFor = (drive: FakeGoogleDrive | FakeGraph, id: string, path?: string): DriveImportItem => {
  const file = drive.files.get(id)!;
  return { id, name: file.name, path: path ?? file.name, mimeType: file.mimeType, size: file.mimeType.startsWith("application/vnd.google-apps.") ? 0 : file.bytes.length, revision: file.mimeType.startsWith("application/vnd.google-apps.") ? file.revision : file.revision };
};
const importInput = (items: DriveImportItem[], extra: Partial<DriveImportJobInput> = {}): DriveImportJobInput => ({ driveImport: true, provider: "google", accountId: GOOGLE, accountLabel: "a@example.com", datasetName: "picked", layout: items.length > 1 ? "folder" : "single", items, ...extra });

function google(env: Env, drive: FakeGoogleDrive, options: { token?: () => string } = {}) {
  return env.createGoogleProvider({
    fetchImpl: drive.fetch,
    sleep: async () => {},
    token: async () => options.token?.() ?? drive.token,
    resourceKeys: async () => ({}),
  });
}

/** What the wizard's single-file import does, reduced to making a dataset of the file. */
const addAsDataset = (env: Env) =>
  vi.fn(async (file: File) => {
    const made = await env.ingestFolderAsDataset(PROJECT, file.name, [{ file, relativePath: file.name }]);
    return { id: made.datasetId, datasetIds: [made.datasetId] };
  });

const deps = (env: Env, provider: ReturnType<typeof google>, extra: object = {}) => ({ projectId: PROJECT, addFile: addAsDataset(env), ingestFolder: env.ingestFolderAsDataset, provider, sleep: async () => {}, freeBytes: async () => null, ...extra });

const versionOf = (env: Env, datasetId: string) => {
  const state = env.useDatasetStore.getState();
  return { dataset: state.datasets[datasetId], version: state.versions[state.datasets[datasetId].currentVersionId] };
};

describe("importing from Google Drive", () => {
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

  it("makes one dataset of several files, records where they came from, and puts no token anywhere", async () => {
    const env = await fresh();
    const drive = new FakeGoogleDrive();
    drive.put({ id: "file-sales-01", name: "sales.csv", bytes: text("id,amount\n1,10\n2,20\n") });
    drive.put({ id: "file-items-02", name: "items.csv", bytes: text("id\n7\n") });
    const { ctx, reports, logs } = makeCtx();
    const input = importInput([itemFor(drive, "file-sales-01"), itemFor(drive, "file-items-02")]);

    const result = await env.runDriveImport(ctx as never, input, deps(env, google(env, drive)));

    const { dataset, version } = versionOf(env, result.datasetId);
    expect(dataset.origin).toBe("cloud_drive");
    expect(version.driveRef).toMatchObject({ provider: "google", accountId: GOOGLE, accountLabel: "a@example.com", layout: "folder", mode: "import" });
    expect(version.driveRef!.items.map((i) => [i.id, i.path, i.revision])).toEqual([
      ["file-sales-01", "sales.csv", "r1"],
      ["file-items-02", "items.csv", "r1"],
    ]);
    expect(version.driveRef!.items[0].checksum).toEqual({ kind: "sha256", value: sha256(drive.files.get("file-sales-01")!.bytes) });
    const assets = await env.useDatasetStore.getState().listAllAssets(version.treeId);
    expect(assets.filter((a) => a.kind === "file").map((a) => a.path).sort()).toEqual(["items.csv", "sales.csv"]);

    // only Google was asked, and the token travelled in the Authorization header alone
    expect(new Set(drive.requests.map((r) => r.url.origin))).toEqual(new Set(["https://www.googleapis.com"]));
    expect(drive.requests.every((r) => !r.url.href.includes(drive.token))).toBe(true);
    const kept = JSON.stringify({ reports, logs, input, version, bundle: env.bundleFormat.sanitizeDatasetEntry({ dataset, versions: [version], assets, recipes: [], profiles: [] }) });
    expect(kept).not.toContain(drive.token);
    expect(logs.at(-1)).toMatch(/Imported 2 files from Google Drive/);
  });

  it("leaves the account out of a bundle", async () => {
    const env = await fresh();
    const drive = new FakeGoogleDrive();
    drive.put({ id: "file-sales-01", name: "sales.csv", bytes: text("a\n1\n") });
    const result = await env.runDriveImport(makeCtx().ctx as never, importInput([itemFor(drive, "file-sales-01")]), deps(env, google(env, drive)));
    const { dataset, version } = versionOf(env, result.datasetId);
    const clean = env.bundleFormat.sanitizeDatasetEntry({ dataset, versions: [version], assets: [], recipes: [], profiles: [] });
    expect(clean.versions[0].driveRef).toMatchObject({ accountId: "", accountLabel: "" });
    expect(clean.versions[0].driveRef!.items[0].id).toBe("file-sales-01");
  });

  it("sends one file through the single-file import, and exports a Google Sheet as a workbook", async () => {
    const env = await fresh();
    const drive = new FakeGoogleDrive();
    drive.put({ id: "sheet-budget-01", name: "Budget", mimeType: SHEET, revision: "2026-02-02T00:00:00Z", exports: { [XLSX]: text("PK-workbook") } });
    const addFile = vi.fn(async (file: File) => {
      expect(file.name).toBe("Budget.xlsx");
      expect(await file.text()).toBe("PK-workbook");
      const made = await env.ingestFolderAsDataset(PROJECT, file.name, [{ file, relativePath: file.name }]);
      return { id: made.datasetId };
    });
    const input = importInput([{ ...itemFor(drive, "sheet-budget-01", "Budget.xlsx"), exportAs: XLSX }]);
    const result = await env.runDriveImport(makeCtx().ctx as never, input, deps(env, google(env, drive), { addFile }));
    expect(addFile).toHaveBeenCalledTimes(1);
    expect(versionOf(env, result.datasetId).version.driveRef!.items[0]).toMatchObject({ path: "Budget.xlsx", exportedAs: XLSX, revision: "2026-02-02T00:00:00Z" });
    expect(drive.requests.some((r) => r.url.pathname.endsWith("/export"))).toBe(true);
  });

  it("says what to do when a Google file is too big to export", async () => {
    const env = await fresh();
    const drive = new FakeGoogleDrive();
    drive.put({ id: "sheet-huge-001", name: "Huge", mimeType: SHEET, revision: "t1", exports: {} });
    const input = importInput([{ ...itemFor(drive, "sheet-huge-001", "Huge.xlsx"), exportAs: XLSX }]);
    await expect(env.runDriveImport(makeCtx().ctx as never, input, deps(env, google(env, drive)))).rejects.toMatchObject({ kind: "too-big-to-export" });
  });

  it("carries on where it stopped after the token runs out half way", async () => {
    const env = await fresh();
    const drive = new FakeGoogleDrive();
    const bytes = Uint8Array.from({ length: 400_000 }, (_, i) => (i * 31) % 251);
    drive.put({ id: "file-big-0001", name: "big.bin", bytes, mimeType: "application/octet-stream" });
    // parts of 128 KB, as when a speed limit is set
    localStorage.setItem("dlway:download-limit", String(64 * 1024));
    const media = () => drive.requests.filter((r) => r.url.searchParams.get("alt") === "media");
    let valid = true;
    const provider = env.createGoogleProvider({
      fetchImpl: async (input, init) => {
        const response = await drive.fetch(input, init);
        // the token stops working after the second part
        if (media().length === 2) valid = false;
        return response;
      },
      sleep: async () => {},
      resourceKeys: async () => ({}),
      token: async (accountId) => {
        if (!valid) throw new env.DriveError("auth", "Your Google sign-in has expired.", { reauth: { provider: "google", accountId } });
        return drive.token;
      },
    });
    const { ctx, id } = makeCtx("job-resume");
    const input = importInput([itemFor(drive, "file-big-0001")]);

    // the file is described first; the failure comes during the download, as a sign-in error that names the account
    const error = (await env.runDriveImport(ctx as never, input, deps(env, provider)).catch((e) => e)) as DriveError;
    expect(error.kind).toBe("auth");
    expect(error.reauth).toEqual({ provider: "google", accountId: GOOGLE });
    expect(media().map((r) => r.headers.get("range"))).toEqual(["bytes=0-131071", "bytes=131072-262143"]);

    // signed in again: the job is retried with the same id
    valid = true;
    drive.requests.length = 0;
    const result = await env.runDriveImport(makeCtx(id).ctx as never, input, deps(env, google(env, drive)));
    expect(media()[0].headers.get("range")).toBe("bytes=262144-393215");
    expect(media()).toHaveLength(2);
    const { version } = versionOf(env, result.datasetId);
    expect(version.driveRef!.items[0].size).toBe(bytes.length);
  });

  it("keeps the parts of the other files when one of them fails", async () => {
    const env = await fresh();
    const { idbDownloadStore } = await import("@/lib/net/downloads/store");
    const drive = new FakeGoogleDrive();
    drive.put({ id: "file-good-001", name: "good.bin", bytes: new Uint8Array(400_000), mimeType: "application/octet-stream" });
    drive.put({ id: "file-bad-0002", name: "bad.bin", bytes: new Uint8Array(100), mimeType: "application/octet-stream" });
    localStorage.setItem("dlway:download-limit", String(64 * 1024));
    let goodHasOnePart!: () => void;
    const onePart = new Promise<void>((resolve) => (goodHasOnePart = resolve));
    const provider = env.createGoogleProvider({
      sleep: async () => {},
      resourceKeys: async () => ({}),
      token: async () => drive.token,
      fetchImpl: async (input, init) => {
        const url = new URL(String(input));
        const range = new Headers(init?.headers).get("range");
        if (url.searchParams.get("alt") !== "media") return drive.fetch(input, init);
        // the other file is refused once the first has its first part, and the first then waits to be stopped
        if (url.pathname.endsWith("file-bad-0002")) {
          await onePart;
          return Response.json({ error: { code: 404 } }, { status: 404 });
        }
        if (range === "bytes=131072-262143") {
          goodHasOnePart();
          return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
        }
        return drive.fetch(input, init);
      },
    });
    const input = importInput([itemFor(drive, "file-good-001"), itemFor(drive, "file-bad-0002")]);
    await expect(env.runDriveImport(makeCtx().ctx as never, input, deps(env, provider))).rejects.toMatchObject({ kind: "not-found" });
    const kept = await idbDownloadStore().list();
    expect(kept.find((r) => r.url.includes("file-good-001"))?.bytesDone).toBe(131072);
  });

  it("refuses a file that changed while it was being read, and makes no dataset", async () => {
    const env = await fresh();
    const drive = new FakeGoogleDrive();
    const file = drive.put({ id: "file-moves-01", name: "moves.csv", bytes: text("a\n1\n") });
    const provider = env.createGoogleProvider({
      fetchImpl: async (input, init) => {
        const response = await drive.fetch(input, init);
        // the file is edited right after its bytes are sent
        if (new URL(String(input)).searchParams.get("alt") === "media") file.revision = "r2";
        return response;
      },
      sleep: async () => {},
      resourceKeys: async () => ({}),
      token: async () => drive.token,
    });
    await expect(env.runDriveImport(makeCtx().ctx as never, importInput([itemFor(drive, "file-moves-01")]), deps(env, provider))).rejects.toMatchObject({ kind: "changed" });
    expect(Object.keys(env.useDatasetStore.getState().datasets)).toEqual([]);
  });

  it("stops before downloading a file the owner has locked, or when there is no room", async () => {
    const env = await fresh();
    const drive = new FakeGoogleDrive();
    drive.put({ id: "file-locked-1", name: "locked.csv", bytes: text("a"), canDownload: false });
    await expect(env.runDriveImport(makeCtx().ctx as never, importInput([itemFor(drive, "file-locked-1")]), deps(env, google(env, drive)))).rejects.toMatchObject({ kind: "cannot-download" });
    expect(drive.requests.some((r) => r.url.searchParams.get("alt") === "media")).toBe(false);

    drive.put({ id: "file-heavy-01", name: "heavy.csv", bytes: text("x".repeat(1000)) });
    await expect(env.runDriveImport(makeCtx().ctx as never, importInput([itemFor(drive, "file-heavy-01")]), deps(env, google(env, drive), { freeBytes: async () => 100 }))).rejects.toThrow(/free in this browser/);
  });

  it("waits out Google asking to slow down", async () => {
    const env = await fresh();
    const drive = new FakeGoogleDrive();
    drive.put({ id: "file-sales-01", name: "sales.csv", bytes: text("a\n1\n") });
    drive.rateLimit = 2;
    const result = await env.runDriveImport(makeCtx().ctx as never, importInput([itemFor(drive, "file-sales-01")]), deps(env, google(env, drive)));
    expect(versionOf(env, result.datasetId).version.driveRef!.items).toHaveLength(1);
  });

  it("fetches a small CSV for the parse options step, marked with where it came from", async () => {
    const env = await fresh();
    const drive = new FakeGoogleDrive();
    drive.put({ id: "file-semi-001", name: "semi.csv", bytes: text("a;b\n1;2\n") });
    const input = importInput([itemFor(drive, "file-semi-001")]);
    expect(env.review.wantsDriveParseStep(input)).toBe(true);
    const { file, driveRef } = await env.review.downloadDriveForReview(input, { provider: google(env, drive) });
    expect(file.name).toBe("semi.csv");
    expect(await file.text()).toBe("a;b\n1;2\n");
    expect(driveRef.items[0]).toMatchObject({ id: "file-semi-001", path: "semi.csv", hash: expect.any(String) });
  });
});

describe("keeping a drive dataset current", () => {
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

  it("says what changed and pulls only that, into a new version", async () => {
    const env = await fresh();
    const drive = new FakeGoogleDrive();
    drive.put({ id: "file-sales-01", name: "sales.csv", bytes: text("id\n1\n") });
    drive.put({ id: "file-items-02", name: "items.csv", bytes: text("id\n7\n") });
    const provider = google(env, drive);
    const made = await env.runDriveImport(makeCtx().ctx as never, importInput([itemFor(drive, "file-sales-01"), itemFor(drive, "file-items-02")]), deps(env, provider));
    const { dataset, version } = versionOf(env, made.datasetId);

    const unchanged = await env.updates.checkDrive(version.driveRef!, { provider });
    expect(env.updates.hasDriveChanges(unchanged)).toBe(false);
    expect(env.updates.describeDriveDiff(unchanged, "google")).toBe("Up to date with Google Drive.");

    Object.assign(drive.files.get("file-sales-01")!, { bytes: text("id\n1\n2\n"), revision: "r2" });
    const diff = await env.updates.checkDrive(version.driveRef!, { provider });
    expect(diff.changed.map((i) => i.name)).toEqual(["sales.csv"]);
    expect(env.updates.describeDriveDiff(diff, "google")).toBe("1 changed in Google Drive since this version.");

    drive.requests.length = 0;
    const pulled = await env.updates.runDrivePull(makeCtx().ctx as never, { drivePull: true, datasetId: dataset.id, versionId: version.id, provider: "google", accountId: GOOGLE }, { projectId: PROJECT, provider, sleep: async () => {}, freeBytes: async () => null });
    expect(pulled.versionId).not.toBe(version.id);
    const next = versionOf(env, dataset.id).version;
    expect(next.createdBy).toBe("sync");
    expect(next.label).toBe("pulled from Google Drive: 1 changed");
    expect(next.driveRef!.items.find((i) => i.id === "file-sales-01")!.revision).toBe("r2");
    // only the changed file's bytes were read
    expect(drive.requests.filter((r) => r.url.searchParams.get("alt") === "media").map((r) => r.url.pathname)).toEqual(["/drive/v3/files/file-sales-01"]);
  });

  it("refuses a pull when a one-file dataset's file is gone, and one onto a newer version", async () => {
    const env = await fresh();
    const drive = new FakeGoogleDrive();
    drive.put({ id: "file-sales-01", name: "sales.csv", bytes: text("id\n1\n") });
    const provider = google(env, drive);
    const made = await env.runDriveImport(makeCtx().ctx as never, importInput([itemFor(drive, "file-sales-01")]), deps(env, provider));
    const { dataset, version } = versionOf(env, made.datasetId);
    // the ingest used here keeps a folder dataset; a one-file dataset has a primary file
    await env.useDatasetStore.getState().addVersion(dataset.id, { createdBy: "import", assets: await env.useDatasetStore.getState().listAllAssets(version.treeId), primaryAssetPath: "sales.csv", stats: version.stats });
    const current = versionOf(env, dataset.id).version;
    await env.useDatasetStore.getState().setDatasetDriveOrigin(dataset.id, version.driveRef!);

    drive.files.delete("file-sales-01");
    const input = { drivePull: true as const, datasetId: dataset.id, versionId: current.id, provider: "google" as const, accountId: GOOGLE };
    const pullDeps = { projectId: PROJECT, provider, sleep: async () => {}, freeBytes: async () => null };
    await expect(env.updates.runDrivePull(makeCtx().ctx as never, input, pullDeps)).rejects.toThrow(/no longer in Google Drive/);
    await expect(env.updates.runDrivePull(makeCtx().ctx as never, { ...input, versionId: version.id }, pullDeps)).rejects.toThrow(/newer version/);
  });
});

describe("OneDrive", () => {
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

  const microsoft = (env: Env, graph: FakeGraph) => env.createMicrosoftProvider({ fetchImpl: graph.fetch, sleep: async () => {}, token: async () => graph.token });
  const msInput = (items: DriveImportItem[], extra: Partial<DriveImportJobInput> = {}) => importInput(items, { provider: "microsoft", accountId: MS, ...extra });

  it("downloads from the address Microsoft gives without sending the token there, and renews an expired one", async () => {
    const env = await fresh();
    const graph = new FakeGraph();
    graph.put({ id: "ms-a", name: "a.csv", bytes: text("id\n1\n") });
    graph.expired.add(1);
    const result = await env.runDriveImport(makeCtx().ctx as never, msInput([itemFor(graph, "ms-a")]), deps(env, microsoft(env, graph)));
    const downloads = graph.requests.filter((r) => r.url.hostname.endsWith("sharepoint.com"));
    expect(downloads.length).toBeGreaterThanOrEqual(2);
    expect(downloads.every((r) => !r.headers.has("authorization") && !r.headers.has("if-range"))).toBe(true);
    expect(graph.issued).toBe(2);
    const { version } = versionOf(env, result.datasetId);
    expect(version.driveRef!.items[0]).toMatchObject({ id: "ms-a", driveId: "drive1", revision: "c1" });
    expect(JSON.stringify(version)).not.toMatch(/tempauth|SECRET-TEMPAUTH|eyJhbGci/);
  });

  it("lists a folder through every page, and counts a new file in it as added", async () => {
    const env = await fresh();
    const graph = new FakeGraph();
    graph.put({ id: "dir", name: "set", folder: true });
    for (const n of [1, 2, 3]) graph.put({ id: `f${n}`, name: `f${n}.csv`, parent: "dir", bytes: text(`n\n${n}\n`) });
    const provider = microsoft(env, graph);
    const files = await provider.listFolder!(MS, { id: "dir", driveId: "drive1" });
    expect(files.map((f) => f.path).sort()).toEqual(["f1.csv", "f2.csv", "f3.csv"]);

    const items = files.map((f) => ({ id: f.id, driveId: f.driveId, name: f.name, path: f.path!, size: f.size, revision: f.revision }));
    const made = await env.runDriveImport(makeCtx().ctx as never, msInput(items, { folders: [{ id: "dir", driveId: "drive1", path: "" }] }), deps(env, provider));
    const { version } = versionOf(env, made.datasetId);

    graph.put({ id: "f4", name: "f4.csv", parent: "dir", bytes: text("n\n4\n") });
    graph.files.delete("f2");
    const diff = await env.updates.checkDrive(version.driveRef!, { provider });
    expect(diff.added.map((i) => i.path)).toEqual(["f4.csv"]);
    expect(diff.removed.map((i) => i.id)).toEqual(["f2"]);
    expect(diff.unchanged.map((i) => i.id).sort()).toEqual(["f1", "f3"]);
  });

  it("never sends the token to an address outside Microsoft Graph", async () => {
    const env = await fresh();
    const { graphJson } = await import("@/lib/cloudDrive/microsoft/graph");
    const asked: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      asked.push(String(input));
      return Response.json({});
    }) as typeof fetch;
    await expect(graphJson("https://evil.example/v1.0/me", { accountId: MS, token: async () => "t", fetchImpl })).rejects.toBeInstanceOf(env.DriveError);
    expect(asked).toEqual([]);
  });
});
