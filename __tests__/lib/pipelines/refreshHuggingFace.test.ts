// data.refreshHuggingFace — a source that follows a public Hugging Face dataset. What is checked: how a dataset, a file path and a
// revision are accepted, the addresses read, that a first refresh publishes, that a commit the last run already delivered downloads
// nothing, that a newer commit with the same file adds no version, that a changed file does, and every way it can go wrong. The Hub is
// a fake fetch that also records what was asked of it.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { PipelineNode } from "../../../lib/pipelines/types";
import { datasetFileUrl, datasetInfoUrl, huggingFaceDatasetProblem, huggingFaceSignature, parseHuggingFaceDataset, repoPathProblem, revisionProblem } from "../../../lib/pipelines/data/huggingFaceRef";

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

describe("which datasets, files and revisions are accepted", () => {
  it("takes owner/name and a huggingface.co/datasets address, and nothing else", () => {
    expect(parseHuggingFaceDataset("scikit-learn/iris")).toEqual({ owner: "scikit-learn", name: "iris" });
    expect(parseHuggingFaceDataset(" https://huggingface.co/datasets/scikit-learn/iris/tree/main?x=1 ")).toEqual({ owner: "scikit-learn", name: "iris" });
    expect(parseHuggingFaceDataset("https://www.huggingface.co/datasets/a/b/")).toEqual({ owner: "a", name: "b" });
    expect(parseHuggingFaceDataset("iris")).toBeNull();
    expect(parseHuggingFaceDataset("a/b/c")).toBeNull();
    expect(parseHuggingFaceDataset("https://huggingface.co/a/b")).toBeNull(); // a model address, not a dataset
    expect(parseHuggingFaceDataset("https://evil.example/datasets/a/b")).toBeNull();
    expect(parseHuggingFaceDataset("../x/y")).toBeNull();
    expect(huggingFaceDatasetProblem("scikit-learn/iris")).toBeNull();
    expect(huggingFaceDatasetProblem("iris")).toContain("owner/name");
  });

  it("takes a path inside the dataset without any way out of it", () => {
    expect(repoPathProblem(undefined)).toBeNull();
    expect(repoPathProblem("  ")).toBeNull();
    expect(repoPathProblem("data/train.csv")).toBeNull();
    for (const bad of ["/etc/passwd", "../x.csv", "a/../b.csv", "a//b.csv", "a\\b.csv", "./a.csv", "a/"]) expect(repoPathProblem(bad), bad).toContain("path inside the dataset");
  });

  it("takes a branch, tag or commit, and nothing that could alter the address", () => {
    expect(revisionProblem(undefined)).toBeNull();
    for (const ok of ["main", "refs/pr/3", "v1.0", "0bda0ce801be0fa2f464ff845a9d5ceae99aad7d"]) expect(revisionProblem(ok), ok).toBeNull();
    for (const bad of ["../x", "a b", "a?b", "x#y", "-flag", "a/"]) expect(revisionProblem(bad), bad).toContain("branch, tag or commit");
  });

  it("builds the two addresses it reads, encoding what needs it", () => {
    const ref = { owner: "scikit-learn", name: "iris" };
    expect(datasetInfoUrl(ref, "main")).toBe("https://huggingface.co/api/datasets/scikit-learn/iris/revision/main");
    expect(datasetInfoUrl(ref, "refs/pr/3")).toBe("https://huggingface.co/api/datasets/scikit-learn/iris/revision/refs%2Fpr%2F3");
    expect(datasetFileUrl(ref, "0bda0ce", "data/my file.csv")).toBe("https://huggingface.co/datasets/scikit-learn/iris/resolve/0bda0ce/data/my%20file.csv");
  });

  it("has the same signature however the dataset is written, and a new one when the file, revision or restart changes", () => {
    const base = { dataset: "Scikit-Learn/Iris" };
    expect(huggingFaceSignature(base)).toBe(huggingFaceSignature({ dataset: " scikit-learn/iris ", revision: "main" })); // main is the default
    expect(huggingFaceSignature(base)).not.toBe(huggingFaceSignature({ ...base, file: "a.csv" }));
    expect(huggingFaceSignature(base)).not.toBe(huggingFaceSignature({ ...base, revision: "v2" }));
    expect(huggingFaceSignature(base)).not.toBe(huggingFaceSignature({ ...base, restartToken: 1 }));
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

/** What the Hub holds right now. */
interface Hub {
  sha: string;
  files: Record<string, string>;
  infoStatus?: number;
  fileStatus?: number;
  /** Fail the request instead of answering (no network). */
  offline?: boolean;
  /** A private dataset: every request must carry this token, or the Hub answers 401 (the same as for a name that doesn't exist). */
  privateToken?: string;
  /** A gated dataset: the file is only given to this token (which has accepted the terms); others get 403. */
  gatedFor?: string;
}

async function setup(env: Env, configPatch: Record<string, unknown> = {}) {
  const hub: Hub = { sha: "0bda0ce801be0fa2f464ff845a9d5ceae99aad7d", files: { "Iris.csv": "id,species\n1,setosa\n2,virginica\n", "README.md": "# iris" } };
  const requests: string[] = [];
  /** The Authorization header each request carried, in order (null when it had none). */
  const authorizations: (string | null)[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push(url);
    const authorization = new Headers(init?.headers).get("authorization");
    authorizations.push(authorization);
    if (hub.offline) throw new TypeError("Failed to fetch");
    if (hub.privateToken && authorization !== `Bearer ${hub.privateToken}`) return new Response("Invalid credentials", { status: 401, statusText: "Unauthorized" });
    if (url.includes("/resolve/") && hub.gatedFor && authorization !== `Bearer ${hub.gatedFor}`) return new Response("Gated", { status: 403, statusText: "Forbidden" });
    if (url.includes("/api/datasets/")) {
      if (hub.infoStatus) return new Response("nope", { status: hub.infoStatus, statusText: "Nope" });
      return new Response(JSON.stringify({ id: "scikit-learn/iris", sha: hub.sha, siblings: Object.keys(hub.files).map((rfilename) => ({ rfilename })) }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.includes("/resolve/")) {
      if (hub.fileStatus) return new Response("nope", { status: hub.fileStatus, statusText: "Nope" });
      const path = decodeURIComponent(url.split("/resolve/")[1].split("/").slice(1).join("/"));
      return new Response(hub.files[path] ?? "", { status: path in hub.files ? 200 : 404, headers: { "content-type": "text/plain" } });
    }
    throw new Error("unexpected request " + url);
  });
  const state = { table: { headers: ["id", "species"], rows: [[1, "setosa"], [2, "virginica"]] } as Table };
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
    node("hf", "data.refreshHuggingFace", { projectId: "proj-1", dataset: "scikit-learn/iris", ...configPatch }),
    node("after", "test.after", { projectId: "proj-1" }),
  ];
  const edges = [{ sourceNodeId: "hf", sourcePort: "output", targetNodeId: "after", targetPort: "in", kind: "data" as const }];
  const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "hf", nodes, edges, requiredCapabilities: ["manualExecution"] });
  env.jobHandler.registerPipelineStepJobHandler();
  const stop = env.runner.startScheduler();
  const run = async () => {
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
    if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    return { run: finished, step: nodeRuns.find((n) => n.nodeId === "hf")!, afterRun: nodeRuns.find((n) => n.nodeId === "after")! };
  };
  return { hub, requests, authorizations, state, behaviour, run, stop };
}

const downloads = (requests: string[]) => requests.filter((r) => r.includes("/resolve/")).length;
const asks = (requests: string[]) => requests.filter((r) => r.includes("/api/datasets/")).length;

describe("data.refreshHuggingFace in runs", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("asks the Hub for the commit, downloads the one table file at exactly that commit, and publishes it", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      expect(first.run.status).toBe("succeeded");
      expect(s.requests).toEqual([
        "https://huggingface.co/api/datasets/scikit-learn/iris/revision/main",
        `https://huggingface.co/datasets/scikit-learn/iris/resolve/${s.hub.sha}/Iris.csv`, // the commit, not the branch name
      ]);
      expect(first.step.note).toMatch(/^First refresh: 2 rows × 2 columns from Hugging Face scikit-learn\/iris \(\d+ bytes\)(?:, |: |\. | - )Iris\.csv is now at v\d+\.$/);
      expect(env.projectStore.getAsset(first.step.outputsByPort!.output.assetId!, "proj-1")!.name).toBe("Iris.csv");
      expect(first.step.watermark).toMatchObject({ upstream: { commit: s.hub.sha, version: null } });
      const version = Object.values(env.useDatasetStore.getState().versions).find((v) => v.label?.includes("@ 0bda0ce"));
      expect(version?.label).toBe("From Hugging Face scikit-learn/iris @ 0bda0ce (Iris.csv)");
      expect(first.afterRun.status).toBe("succeeded");
    } finally {
      s.stop();
    }
  });

  it("downloads nothing when the commit is the one delivered last time, and skips what follows", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      await s.run();
      const before = downloads(s.requests);
      const second = await s.run();
      expect(second.run.status).toBe("succeeded");
      expect(downloads(s.requests)).toBe(before);
      expect(asks(s.requests)).toBe(2);
      expect(second.step.note).toBe("Hugging Face scikit-learn/iris hasn't changed since the last successful run.");
      expect(Object.keys(second.step.outputsByPort ?? {})).toEqual([]);
      expect(second.afterRun.status).toBe("skipped");
    } finally {
      s.stop();
    }
  });

  it("hands on the version it delivered last time when asked to, still without downloading", async () => {
    const env = await freshEnv();
    const s = await setup(env, { whenUnchanged: "pass" });
    try {
      const first = await s.run();
      const before = downloads(s.requests);
      const second = await s.run();
      expect(downloads(s.requests)).toBe(before);
      expect(second.step.outputsByPort?.output.versionId).toBe(first.step.outputsByPort?.output.versionId);
      expect(second.afterRun.status).toBe("succeeded");
    } finally {
      s.stop();
    }
  });

  it("publishes again when a newer commit changed the file, and adds nothing when it only changed other files", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      s.hub.sha = "1111111111111111111111111111111111111111";
      s.hub.files["README.md"] = "# a new readme"; // a newer commit that left the table file alone
      const same = await s.run();
      expect(same.step.note).toContain("hasn't changed since the last successful run");
      expect(same.step.watermark).toMatchObject({ upstream: { commit: "1111111111111111111111111111111111111111" } }); // now knows it has seen this commit
      expect(Object.keys(same.step.outputsByPort ?? {})).toEqual([]);

      s.hub.sha = "2222222222222222222222222222222222222222";
      s.hub.files["Iris.csv"] = "id,species\n1,setosa\n2,virginica\n3,versicolor\n";
      s.state.table = { headers: ["id", "species"], rows: [[1, "setosa"], [2, "virginica"], [3, "versicolor"]] };
      const changed = await s.run();
      expect(changed.step.note).toMatch(/^The dataset has newer data: 3 rows × 2 columns from Hugging Face scikit-learn\/iris/);
      const history = Object.values(env.useDatasetStore.getState().versions).filter((v) => v.datasetId === first.step.outputsByPort!.output.assetId && v.primaryAssetPath);
      expect(history).toHaveLength(2);
    } finally {
      s.stop();
    }
  });

  it("reads the file it was told to when there are several, and asks to be told when there are", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      s.hub.files = { "data/train.csv": "a\n1\n", "data/test.csv": "a\n2\n" };
      const asked = await s.run();
      expect(asked.run.status).toBe("failed");
      expect(asked.step.errorMessage).toContain("Hugging Face scikit-learn/iris has 2 table files: data/train.csv, data/test.csv");
      expect(asked.step.errorMessage).toContain("Name the one to read");
      expect(downloads(s.requests)).toBe(0); // it decided from the file list, before downloading anything
    } finally {
      s.stop();
    }
    const env2 = await freshEnv();
    const named = await setup(env2, { file: "data/test.csv" });
    try {
      named.hub.files = { "data/train.csv": "a\n1\n", "data/test.csv": "a\n2\n" };
      const ok = await named.run();
      expect(ok.run.status).toBe("succeeded");
      expect(named.requests.at(-1)).toBe(`https://huggingface.co/datasets/scikit-learn/iris/resolve/${named.hub.sha}/data/test.csv`);
      expect(env2.projectStore.getAsset(ok.step.outputsByPort!.output.assetId!, "proj-1")!.name).toBe("test.csv");
    } finally {
      named.stop();
    }
  });

  it("follows the revision it was given", async () => {
    const env = await freshEnv();
    const s = await setup(env, { revision: "refs/pr/3" });
    try {
      await s.run();
      expect(s.requests[0]).toBe("https://huggingface.co/api/datasets/scikit-learn/iris/revision/refs%2Fpr%2F3");
    } finally {
      s.stop();
    }
  });

  it("does not count a run that did not succeed as delivered", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      s.behaviour.downstreamFails = true;
      expect((await s.run()).run.status).toBe("failed");
      s.behaviour.downstreamFails = false;
      const before = downloads(s.requests);
      const retry = await s.run();
      expect(downloads(s.requests)).toBe(before + 1);
      expect(retry.step.note).toMatch(/^First refresh/);
    } finally {
      s.stop();
    }
  });

  it("says what is wrong when the dataset isn't there, is gated, the Hub fails or can't be reached, or the file is too big", async () => {
    const cases: { name: string; prepare: (s: Awaited<ReturnType<typeof setup>>) => void; message: string }[] = [
      { name: "missing", prepare: (s) => (s.hub.infoStatus = 404), message: "wasn't found, or it is private or gated" },
      { name: "unknown name (the Hub says 401)", prepare: (s) => (s.hub.infoStatus = 401), message: "the Hub gives the same answer for a name that doesn't exist" },
      { name: "forbidden", prepare: (s) => (s.hub.infoStatus = 403), message: "wasn't found, or it is private or gated" },
      { name: "gated file", prepare: (s) => (s.hub.fileStatus = 403), message: "won't give out Iris.csv without a login" },
      { name: "server error", prepare: (s) => (s.hub.infoStatus = 500), message: "answered 500" },
      { name: "offline", prepare: (s) => (s.hub.offline = true), message: "Couldn't reach Hugging Face: Failed to fetch" },
      { name: "no file", prepare: (s) => (s.hub.fileStatus = 404), message: "answered 404 Nope for Iris.csv" },
      { name: "no table", prepare: (s) => (s.hub.files = { "README.md": "# hi" }), message: "has no table file" },
    ];
    for (const c of cases) {
      const env = await freshEnv();
      const s = await setup(env);
      try {
        c.prepare(s);
        const result = await s.run();
        expect(result.run.status, c.name).toBe("failed");
        expect(result.step.errorMessage, c.name).toContain(c.message);
      } finally {
        s.stop();
      }
    }
  });

  it("validates its settings", async () => {
    const env = await freshEnv();
    const adapter = env.registry.getOperationAdapter("data.refreshHuggingFace")!;
    const ok = { projectId: "proj-1", dataset: "scikit-learn/iris" };
    expect((await adapter.validate(ok)).ok).toBe(true);
    expect((await adapter.validate({ ...ok, dataset: "" })).ok).toBe(false);
    expect((await adapter.validate({ ...ok, dataset: "iris" })).issues[0].message).toContain("owner/name");
    expect((await adapter.validate({ ...ok, file: "../secret" })).issues[0].message).toContain("path inside the dataset");
    expect((await adapter.validate({ ...ok, revision: "a b" })).issues[0].message).toContain("branch, tag or commit");
  });
});

describe("data.refreshHuggingFace with the saved token", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("@/lib/huggingface/token");
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const saved = (token: string | null) => vi.doMock("@/lib/huggingface/token", () => ({ getHfToken: async () => token }));

  it("sends nothing of the sort unless the step is set to use the token, even when one is saved", async () => {
    saved("hf_secret");
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      expect(first.run.status).toBe("succeeded");
      expect(s.authorizations).toEqual([null, null]);
    } finally {
      s.stop();
    }
  });

  it("reads a private dataset with the saved token, on both requests, and says so nowhere in what it keeps", async () => {
    saved("hf_secret");
    const env = await freshEnv();
    const s = await setup(env, { useSavedToken: true });
    s.hub.privateToken = "hf_secret";
    try {
      const first = await s.run();
      expect(first.run.status).toBe("succeeded");
      expect(s.authorizations).toEqual(["Bearer hf_secret", "Bearer hf_secret"]);
      // The token went to the Hub's own address and nowhere else.
      expect(s.requests.every((r) => r.startsWith("https://huggingface.co/"))).toBe(true);
      // And it is not in the saved pipeline, the run, its steps or what they recorded.
      const revisions = await env.revisionStore.listRevisionsByDefinition((await env.revisionStore.listDefinitionsByProject("proj-1"))[0].id);
      const kept = JSON.stringify({ revisions, run: first.run, step: first.step, assets: env.projectStore.getProjectAssets("proj-1") });
      expect(kept).not.toContain("hf_secret");
      expect(revisions[0].nodes.find((n) => n.id === "hf")?.config).toMatchObject({ useSavedToken: true });
    } finally {
      s.stop();
    }
  });

  it("fails clearly, before asking the Hub anything, when the step wants a token and none is saved", async () => {
    saved(null);
    const env = await freshEnv();
    const s = await setup(env, { useSavedToken: true });
    try {
      const failed = await s.run();
      expect(failed.run.status).toBe("failed");
      expect(failed.step.errorMessage).toMatch(/No Hugging Face token is saved in this browser/);
      expect(failed.step.errorMessage).toMatch(/Data Hub/);
      expect(s.requests).toEqual([]);
    } finally {
      s.stop();
    }
  });

  it("points a private dataset read without the token at the setting that fixes it", async () => {
    saved("hf_secret");
    const env = await freshEnv();
    const s = await setup(env);
    s.hub.privateToken = "hf_secret";
    try {
      const failed = await s.run();
      expect(failed.run.status).toBe("failed");
      expect(failed.step.errorMessage).toMatch(/wasn't found, or it is private or gated/);
      expect(failed.step.errorMessage).toMatch(/Use my Hugging Face token/);
    } finally {
      s.stop();
    }
  });

  it("says the token isn't accepted when the Hub turns it down, and that it can't see the dataset when it answers not found", async () => {
    saved("hf_wrong");
    const env = await freshEnv();
    const s = await setup(env, { useSavedToken: true });
    s.hub.privateToken = "hf_secret";
    try {
      const rejected = await s.run();
      expect(rejected.step.errorMessage).toMatch(/doesn't accept the token saved in this browser/);
      expect(rejected.step.errorMessage).not.toContain("hf_wrong");
    } finally {
      s.stop();
    }

    const env2 = await freshEnv();
    const t2 = await setup(env2, { useSavedToken: true });
    t2.hub.infoStatus = 404;
    try {
      const missing = await t2.run();
      expect(missing.step.errorMessage).toMatch(/wasn't found, or the saved token can't read it/);
    } finally {
      t2.stop();
    }
  });

  it("tells a gated dataset's reader to accept its terms with the token's own account", async () => {
    saved("hf_secret");
    const env = await freshEnv();
    const s = await setup(env, { useSavedToken: true });
    s.hub.gatedFor = "hf_someone_else";
    try {
      const failed = await s.run();
      expect(failed.run.status).toBe("failed");
      expect(failed.step.errorMessage).toMatch(/won't give out Iris\.csv to the saved token/);
      expect(failed.step.errorMessage).toMatch(/accept its terms/);
    } finally {
      s.stop();
    }
  });
});
