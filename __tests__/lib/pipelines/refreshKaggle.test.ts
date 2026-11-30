// data.refreshKaggle — a source that follows a Kaggle dataset through DLWAY's own server routes. What is checked: which dataset names
// are accepted, which file is taken out of an archive, that a first refresh publishes, that a version Kaggle hasn't changed is not
// downloaded again (and skips or hands on what follows), that a newer version publishes again, that identical content adds nothing,
// and that every way it can go wrong says what happened. The server routes are stood in for by a fake fetch.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import fs from "node:fs";
import path from "node:path";
import { zipSync, strToU8 } from "fflate";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { PipelineNode } from "../../../lib/pipelines/types";
import { chooseTableFile, kaggleDatasetProblem, kaggleSignature, parseKaggleDataset } from "../../../lib/pipelines/data/kaggleRef";

let mockedActiveProjectId: string | null = null;

vi.mock("@/lib/project-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/project-store")>();
  return {
    ...actual,
    setActiveProjectId: (id: string | null) => {
      mockedActiveProjectId = id;
      actual.setActiveProjectId(id);
    },
    getActiveProjectId: () => mockedActiveProjectId,
    getProjectLockState: () => "leader" as const,
    subscribeProjectLock: () => () => {},
  };
});

describe("which Kaggle datasets are accepted", () => {
  it("takes owner/dataset and a Kaggle page address, and refuses everything else, in words", () => {
    expect(parseKaggleDataset("zynicide/wine-reviews")).toEqual({ ownerSlug: "zynicide", datasetSlug: "wine-reviews" });
    expect(parseKaggleDataset("  https://www.kaggle.com/datasets/zynicide/wine-reviews/data?select=x.csv  ")).toEqual({ ownerSlug: "zynicide", datasetSlug: "wine-reviews" });
    expect(parseKaggleDataset("https://kaggle.com/zynicide/wine-reviews/")).toEqual({ ownerSlug: "zynicide", datasetSlug: "wine-reviews" });
    expect(parseKaggleDataset("wine-reviews")).toBeNull();
    expect(parseKaggleDataset("a/b/c")).toBeNull();
    expect(parseKaggleDataset("../etc/passwd")).toBeNull();
    expect(parseKaggleDataset("https://evil.example/zynicide/wine-reviews")).toBeNull();
    expect(kaggleDatasetProblem("zynicide/wine-reviews")).toBeNull();
    expect(kaggleDatasetProblem("wine")).toContain("owner/dataset");
  });

  it("gives the same signature however the dataset is written, and a new one when the file or the request to publish again changes", () => {
    const base = { dataset: "Zynicide/Wine-Reviews", fileName: undefined, restartToken: undefined };
    expect(kaggleSignature(base)).toBe(kaggleSignature({ ...base, dataset: " zynicide/wine-reviews " }));
    expect(kaggleSignature(base)).not.toBe(kaggleSignature({ ...base, fileName: "a.csv" }));
    expect(kaggleSignature(base)).not.toBe(kaggleSignature({ ...base, restartToken: 1 }));
  });
});

describe("choosing the table file of an archive", () => {
  it("takes the only table file, ignoring folders, hidden files and what isn't a table", () => {
    expect(chooseTableFile(["data.csv", "README.md", "images/", "__MACOSX/._data.csv", ".DS_Store"], undefined)).toEqual({ ok: true, name: "data.csv" });
  });

  it("finds a named file by its full path, its name in any case, or its name without the folder", () => {
    const names = ["train/a.csv", "test/b.csv", "notes.txt"];
    expect(chooseTableFile(names, "test/b.csv")).toEqual({ ok: true, name: "test/b.csv" });
    expect(chooseTableFile(names, "TEST/B.CSV")).toEqual({ ok: true, name: "test/b.csv" });
    expect(chooseTableFile(names, "a.csv")).toEqual({ ok: true, name: "train/a.csv" });
  });

  it("lists the choices when there are several or none, and when the named file isn't there", () => {
    const several = chooseTableFile(["a.csv", "b.csv"], undefined);
    expect(several).toMatchObject({ ok: false, message: expect.stringContaining("2 table files: a.csv, b.csv") });
    const none = chooseTableFile(["picture.png", "readme.md"], undefined);
    expect(none).toMatchObject({ ok: false, message: expect.stringContaining("no table file") });
    expect(none.ok ? "" : none.message).toContain("picture.png");
    const missing = chooseTableFile(["a.csv", "b.csv"], "c.csv");
    expect(missing).toMatchObject({ ok: false, message: expect.stringContaining('no file called "c.csv"') });
  });
});

interface Table { headers: string[]; rows: (string | number | null)[][] }

function tableEngine(state: { table: Table }): EngineHandle {
  const typeOf = (t: Table, i: number) => (t.rows.every((r) => r[i] === null || typeof r[i] === "number") ? "Float64" : "Utf8");
  return {
    query: async (): Promise<EngineQueryResult> => ({ columns: state.table.headers.map((n, i) => ({ name: n, type: typeOf(state.table, i) })), rowCount: state.table.rows.length, rows: state.table.rows }),
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async () => {},
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const registry = await import("../../../lib/pipelines/adapters/registry");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const jobHandler = await import("../../../lib/jobs/handlers/pipelineStep");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, registry, revisionStore, coordinator, runsStore, runner, jobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const node = (id: string, operationId: string, config: unknown): PipelineNode => ({ id, operationId, operationVersion: 1, config, inputs: [], outputs: [] });

/** What Kaggle (through the server routes) holds right now. */
interface Remote {
  version: number | null;
  lastUpdated: string | null;
  files: Record<string, string>;
  /** Answer the download with this status instead of the archive. */
  downloadStatus?: number;
  detailStatus?: number;
  /** Send these bytes as the archive instead of one built from `files`. */
  archive?: Uint8Array;
  signedIn: boolean;
}

async function setup(env: Env, configPatch: Record<string, unknown> = {}) {
  const remote: Remote = { version: 3, lastUpdated: "2026-05-01T00:00:00Z", files: { "wine.csv": "id,name\n1,a\n2,b\n" }, signedIn: true };
  const requests: { url: string; method: string; auth: string | null; range: string | null }[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    requests.push({ url, method: init?.method ?? "GET", auth: headers.get("authorization"), range: headers.get("range") });
    // The archive comes in parts through the ranged route (as the app asks for it), or whole through the older one.
    if (url.includes("/datasets/download-range")) {
      if (remote.downloadStatus) return new Response(JSON.stringify({ error: "No Kaggle credential saved, add one first" }), { status: remote.downloadStatus, headers: { "content-type": "application/json" } });
      const archive = remote.archive ?? zipSync(Object.fromEntries(Object.entries(remote.files).map(([name, text]) => [name, strToU8(text)])));
      const m = /^bytes=(\d+)-(\d+)$/.exec(headers.get("range") ?? "");
      if (!m) return new Response("send a range", { status: 400 });
      const from = Number(m[1]);
      const to = Math.min(Number(m[2]), archive.length - 1);
      if (from >= archive.length) return new Response(null, { status: 416 });
      return new Response(archive.slice(from, to + 1) as BlobPart, { status: 206, headers: { "content-range": `bytes ${from}-${to}/${archive.length}`, etag: '"v1"' } });
    }
    if (url.endsWith("/datasets/download")) {
      if (remote.downloadStatus) return new Response(JSON.stringify({ error: "No Kaggle credential saved, add one first" }), { status: remote.downloadStatus, headers: { "content-type": "application/json" } });
      const archive = remote.archive ?? zipSync(Object.fromEntries(Object.entries(remote.files).map(([name, text]) => [name, strToU8(text)])));
      return new Response(archive as BlobPart, { status: 200, headers: { "content-type": "application/zip" } });
    }
    if (url.includes("/api/studio/kaggle/datasets/")) {
      if (remote.detailStatus) return new Response(JSON.stringify({ error: "rate limited" }), { status: remote.detailStatus, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ dataset: { currentVersionNumber: remote.version, lastUpdated: remote.lastUpdated, licenseName: "CC0" } }), { status: 200, headers: { "content-type": "application/json" } });
    }
    throw new Error("unexpected request " + url);
  });
  const state = { table: { headers: ["id", "name"], rows: [[1, "a"], [2, "b"]] } as Table };
  env.jobHandler.setPipelineStepEngineFactoryForTests(async () => tableEngine(state));
  const behaviour = { downstreamFails: false };
  env.registry.registerOperationAdapter({
    operationId: "test.after", operationVersion: 1, owningModule: "test", inputPorts: [{ name: "in", kind: "Dataset", required: true }], outputPorts: [],
    requiredCapabilities: ["manualExecution"], sideEffects: "read-only", usesEngine: false,
    capabilities: { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
    validate: async () => ({ ok: true, issues: [] }),
    execute: async () => (behaviour.downstreamFails ? { ok: false, outputs: {}, diagnostics: [], reason: "downstream failed" } : { ok: true, outputs: {}, diagnostics: [] }),
  });
  const nodes = [
    node("kaggle", "data.refreshKaggle", { projectId: "proj-1", dataset: "zynicide/wine-reviews", ...configPatch }),
    node("after", "test.after", { projectId: "proj-1" }),
  ];
  const edges = [{ sourceNodeId: "kaggle", sourcePort: "output", targetNodeId: "after", targetPort: "in", kind: "data" as const }];
  const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "kaggle", nodes, edges, requiredCapabilities: ["manualExecution"] });
  env.jobHandler.registerPipelineStepJobHandler();
  const stop = env.runner.startScheduler();
  const run = async () => {
    // The step asks for the signed-in account's token; a test says whether there is one.
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
    if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    return { run: finished, step: nodeRuns.find((n) => n.nodeId === "kaggle")!, afterRun: nodeRuns.find((n) => n.nodeId === "after")! };
  };
  return { remote, requests, state, behaviour, run, stop };
}

/** How many times the archive was asked for: once for each whole download, or for the first part of a download in parts (a small archive is one part). */
const downloads = (requests: { url: string; range?: string | null }[]) => requests.filter((r) => r.url.endsWith("/datasets/download") || (r.url.includes("/datasets/download-range") && /^bytes=0-/.test(r.range ?? ""))).length;

describe("data.refreshKaggle in runs", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("@/lib/account-store");
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  /** The account store the step reads its token from: signed in with a token, or not. */
  async function signedIn(token: string | null) {
    vi.doMock("@/lib/account-store", () => ({ useAccountStore: { getState: () => ({ getValidToken: async () => token }) } }));
  }

  it("downloads the first time, reads the one table file, and publishes it with the Kaggle version on the watermark", async () => {
    await signedIn("tok-1");
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      expect(first.run.status).toBe("succeeded");
      expect(first.step.note).toMatch(/^First refresh: 2 rows × 2 columns from Kaggle zynicide\/wine-reviews \(\d+ bytes\)(?:, |: |\. | - )wine\.csv is now at v\d+\.$/);
      const dataset = env.projectStore.getAsset(first.step.outputsByPort!.output.assetId!, "proj-1")!;
      expect(dataset.name).toBe("wine.csv");
      expect(first.step.watermark).toMatchObject({ upstream: { version: 3, lastUpdated: "2026-05-01T00:00:00Z" } });
      expect(first.step.watermark?.contentHash).toMatch(/^sha256-/);
      expect(first.afterRun.status).toBe("succeeded");
      // it asked as the signed-in account: the download carries the bearer token
      const download = s.requests.find((r) => r.url.includes("/datasets/download"))!;
      expect(download).toMatchObject({ method: "GET", auth: "Bearer tok-1", range: expect.stringMatching(/^bytes=0-/) });
    } finally {
      s.stop();
    }
  });

  it("reads the archive Kaggle really sends: its headers declare 4 GB for every file, and it holds a sqlite database beside the table", async () => {
    await signedIn("tok-1");
    const env = await freshEnv();
    const s = await setup(env);
    try {
      s.remote.archive = new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "kaggle-iris.zip")));
      const first = await s.run();
      expect(first.run.status).toBe("succeeded");
      expect(first.step.note).toMatch(/^First refresh: .* from Kaggle zynicide\/wine-reviews \(5,107 bytes\)/);
      const dataset = env.projectStore.getAsset(first.step.outputsByPort!.output.assetId!, "proj-1")!;
      expect(dataset.name).toBe("Iris.csv");
    } finally {
      s.stop();
    }
  });

  it("asks Kaggle for its version and downloads nothing when it is the one delivered last time, skipping what follows", async () => {
    await signedIn("tok-1");
    const env = await freshEnv();
    const s = await setup(env);
    try {
      await s.run();
      const before = downloads(s.requests);
      const second = await s.run();
      expect(second.run.status).toBe("succeeded");
      expect(downloads(s.requests)).toBe(before); // no second download
      expect(second.step.note).toContain("Kaggle zynicide/wine-reviews hasn't changed since the last successful run.");
      expect(Object.keys(second.step.outputsByPort ?? {})).toEqual([]);
      expect(second.afterRun.status).toBe("skipped");
      // and the watermark it carried forward still names the delivered version
      expect(second.step.watermark).toMatchObject({ upstream: { version: 3 } });
    } finally {
      s.stop();
    }
  });

  it("hands on the version it delivered last time when asked to, still without downloading", async () => {
    await signedIn("tok-1");
    const env = await freshEnv();
    const s = await setup(env, { whenUnchanged: "pass" });
    try {
      const first = await s.run();
      const before = downloads(s.requests);
      const second = await s.run();
      expect(downloads(s.requests)).toBe(before);
      expect(second.step.note).toMatch(/handing on v\d+\./);
      expect(second.step.outputsByPort?.output.versionId).toBe(first.step.outputsByPort?.output.versionId);
      expect(second.afterRun.status).toBe("succeeded");
    } finally {
      s.stop();
    }
  });

  it("downloads and publishes again when Kaggle has a newer version, and says so", async () => {
    await signedIn("tok-1");
    const env = await freshEnv();
    const s = await setup(env);
    try {
      await s.run();
      s.remote.version = 4;
      s.remote.lastUpdated = "2026-06-01T00:00:00Z";
      s.remote.files = { "wine.csv": "id,name\n1,a\n2,b\n3,c\n" };
      s.state.table = { headers: ["id", "name"], rows: [[1, "a"], [2, "b"], [3, "c"]] };
      const before = downloads(s.requests);
      const third = await s.run();
      expect(downloads(s.requests)).toBe(before + 1);
      expect(third.step.note).toMatch(/^Kaggle has newer data: 3 rows × 2 columns from Kaggle zynicide\/wine-reviews/);
      expect(third.step.watermark).toMatchObject({ upstream: { version: 4, lastUpdated: "2026-06-01T00:00:00Z" } });
      const versions = Object.values(env.useDatasetStore.getState().versions).filter((v) => v.datasetId === third.step.outputsByPort!.output.assetId);
      expect(versions.some((v) => v.label?.includes("v4"))).toBe(true);
    } finally {
      s.stop();
    }
  });

  it("adds no version when a newer Kaggle version left the table file as it was", async () => {
    await signedIn("tok-1");
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      s.remote.version = 4; // Kaggle re-published, the table is byte for byte the same
      const second = await s.run();
      expect(second.step.note).toContain("hasn't changed since the last successful run");
      expect(Object.keys(second.step.outputsByPort ?? {})).toEqual([]);
      expect(second.step.watermark).toMatchObject({ upstream: { version: 4 } }); // now knows it has seen v4
      const versions = Object.values(env.useDatasetStore.getState().versions).filter((v) => v.datasetId === first.step.outputsByPort!.output.assetId);
      expect(versions.filter((v) => v.primaryAssetPath).length).toBe(1);
    } finally {
      s.stop();
    }
  });

  it("downloads to compare when Kaggle can't be asked about its version, rather than trusting nothing changed", async () => {
    await signedIn("tok-1");
    const env = await freshEnv();
    const s = await setup(env);
    try {
      await s.run();
      s.remote.detailStatus = 429;
      const before = downloads(s.requests);
      const second = await s.run();
      expect(downloads(s.requests)).toBe(before + 1);
      expect(second.run.status).toBe("succeeded"); // the same file, so still nothing new
      expect(second.step.note).toContain("hasn't changed");
    } finally {
      s.stop();
    }
  });

  it("does not count a run that did not succeed as delivered", async () => {
    await signedIn("tok-1");
    const env = await freshEnv();
    const s = await setup(env);
    try {
      s.behaviour.downstreamFails = true;
      const failed = await s.run();
      expect(failed.run.status).toBe("failed");
      s.behaviour.downstreamFails = false;
      const before = downloads(s.requests);
      const retry = await s.run();
      expect(downloads(s.requests)).toBe(before + 1); // it delivers again: the failed run never committed its position
      expect(retry.step.note).toMatch(/^First refresh/);
    } finally {
      s.stop();
    }
  });

  it("says what is wrong when nobody is signed in, the credential is missing, the file is not there, or the archive holds no table", async () => {
    await signedIn(null);
    const env = await freshEnv();
    let s = await setup(env);
    try {
      const anonymous = await s.run();
      expect(anonymous.run.status).toBe("failed");
      expect(anonymous.step.errorMessage).toContain("Sign in to DLWAY");
      expect(downloads(s.requests)).toBe(0);
    } finally {
      s.stop();
    }

    await signedIn("tok-1");
    const env2 = await freshEnv();
    s = await setup(env2);
    try {
      s.remote.downloadStatus = 404;
      const noKey = await s.run();
      expect(noKey.step.errorMessage).toContain("No Kaggle credential saved");
    } finally {
      s.stop();
    }

    const env3 = await freshEnv();
    s = await setup(env3, { fileName: "nope.csv" });
    try {
      s.remote.files = { "a.csv": "x\n1\n", "b.csv": "x\n2\n" };
      const missing = await s.run();
      expect(missing.step.errorMessage).toContain('no file called "nope.csv"');
      expect(missing.step.errorMessage).toContain("a.csv, b.csv");
    } finally {
      s.stop();
    }

    const env4 = await freshEnv();
    s = await setup(env4);
    try {
      s.remote.files = { "readme.md": "# hi" };
      const none = await s.run();
      expect(none.step.errorMessage).toContain("no table file");
    } finally {
      s.stop();
    }
  });

  it("validates its settings", async () => {
    const env = await freshEnv();
    const adapter = env.registry.getOperationAdapter("data.refreshKaggle")!;
    expect((await adapter.validate({ projectId: "proj-1", dataset: "zynicide/wine-reviews" })).ok).toBe(true);
    expect((await adapter.validate({ projectId: "proj-1", dataset: "" })).ok).toBe(false);
    const bad = await adapter.validate({ projectId: "proj-1", dataset: "wine-reviews" });
    expect(bad.ok).toBe(false);
    expect(bad.issues[0].message).toContain("owner/dataset");
  });
});
