// The Copilot's deployment tools use the real records, the real build and the real checks, with Hugging Face stood in for by the library's own calls. These tests check what the tools
// promise: reading is free, a deployment is only ever a record until it is built, a check sends nothing anywhere, and publishing needs a connection the tool cannot make for itself.

import "fake-indexeddb/auto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { realModelParts } from "../helpers/realModel";
import type { ModelArtifactFile } from "../../lib/ml/modelArtifact";
import { makeMockContext } from "./mock-context";

const hub = vi.hoisted(() => ({
  createRepo: vi.fn(async () => ({ repoUrl: "x", id: "i" })),
  commit: vi.fn(async () => ({ commit: { oid: "abc", url: "https://huggingface.co/c/abc" }, hookOutput: "" })),
  listFiles: vi.fn(async function* () {}),
  deleteRepo: vi.fn(async () => undefined),
}));
vi.mock("@huggingface/hub", () => hub);
vi.mock("@/lib/account-store", () => ({ bumpCounter: vi.fn(), logActivity: vi.fn(), getGitHubCredentials: vi.fn(() => ({ token: "", username: "", authorName: "", authorEmail: "", remoteUrl: "", corsProxy: "" })) }));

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

const runtimeDir = join(process.cwd(), "public");

// Each test has a project of its own: the store keeps what it holds in memory between tests.
let counter = 0;

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const pid = `proj-${++counter}`;
  const projectStore = await import("../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId(pid);
  projectStore.ensureProject(pid, pid);
  const browserModels = await import("../../lib/ml/browserModels");
  const records = await import("../../lib/deploy/records");
  const token = await import("../../lib/huggingface/token");
  const tools = await import("../../lib/copilot/tools/deployments");
  return { pid, projectStore, browserModels, records, token, tools };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const shared = {
  formatVersion: 1 as const, kind: "model" as const, modelName: "flower-net", savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs" as const,
  modality: { input: "tabular", output: "classification" } as ModelArtifactFile["modality"], inputShape: [2],
  featureNames: ["sepal_length", "sepal_width"] as string[] | undefined, classNames: ["setosa", "versicolor", "virginica"],
};
let classifier: ModelArtifactFile;
beforeAll(async () => {
  classifier = { ...shared, ...(await realModelParts({ kind: "tabular", inputs: 2, classes: 3 })) };
});

const text = (r: { content: unknown }) => (typeof r.content === "string" ? r.content : JSON.stringify(r.content));
const ctx = () => makeMockContext();
const model = async (env: Env, name = "flower-net") => (await env.browserModels.registerBrowserModel(env.pid, { ...classifier, modelName: name }, { reuseExisting: false }))!.asset;

describe("Copilot deployment tools", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
    mockedActiveProjectId = null;
    hub.createRepo.mockClear();
    hub.commit.mockClear();
    // The runtime files the build reads are served from the repository's own public folder.
    vi.stubGlobal("fetch", async (url: string) => new Response(new Uint8Array(await readFile(join(runtimeDir, String(url).replace(/^\//, ""))))));
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
    vi.unstubAllGlobals();
  });

  it("says so when no project is open", async () => {
    const env = await freshEnv();
    mockedActiveProjectId = null;
    for (const tool of [env.tools.deploymentsListTool, env.tools.deploymentsGetTool, env.tools.deploymentsCreateTool, env.tools.deploymentsCheckTool, env.tools.deploymentsPublishTool]) {
      const result = await tool.execute({ deployment: "x", model: "x", destination: "huggingface-space" }, ctx());
      expect(result.isError).toBe(true);
      expect(text(result)).toMatch(/No project is open/);
    }
  });

  it("makes a deployment for a model by name, finds it again, and lists it as a draft that runs on TensorFlow.js", async () => {
    const env = await freshEnv();
    mockedActiveProjectId = env.pid;
    expect(text(await env.tools.deploymentsListTool.execute({}, ctx()))).toMatch(/No deployments in this project yet/);
    const asset = await model(env);
    const made = await env.tools.deploymentsCreateTool.execute({ model: "Flower-Net", name: "Flowers" }, ctx());
    expect(made.isError).toBeFalsy();
    const id = JSON.parse(text(made)).id as string;
    expect(JSON.parse(text(await env.tools.deploymentsCreateTool.execute({ model: asset.id }, ctx()))).id).toBe(id);
    const list = JSON.parse(text(await env.tools.deploymentsListTool.execute({}, ctx())));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, name: "Flowers", kind: "trained model", state: "draft", runsOn: { browser: "TensorFlow.js", weights: "float32" }, live: [], lastBuild: null });
  });

  it("names the models there are when one is asked for that is not", async () => {
    const env = await freshEnv();
    mockedActiveProjectId = env.pid;
    await model(env, "flower-net");
    const result = await env.tools.deploymentsCreateTool.execute({ model: "nope" }, ctx());
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/No model "nope".*flower-net/);
  });

  it("shows what a deployment's model takes and gives, and what is not known yet", async () => {
    const env = await freshEnv();
    mockedActiveProjectId = env.pid;
    await model(env);
    await env.tools.deploymentsCreateTool.execute({ model: "flower-net" }, ctx());
    const got = JSON.parse(text(await env.tools.deploymentsGetTool.execute({ deployment: "flower-net" }, ctx())));
    expect(got).toMatchObject({ name: "flower-net", targets: ["webApp"], takes: expect.stringContaining("sepal_length"), gives: [expect.stringContaining("setosa")] });
    expect(Array.isArray(got.notKnownYet)).toBe(true);
    const missing = await env.tools.deploymentsGetTool.execute({ deployment: "gone" }, ctx());
    expect(missing.isError).toBe(true);
    expect(text(missing)).toMatch(/Known deployments: flower-net/);
  });

  it("builds and checks in memory, reports each check, and sends nothing anywhere", async () => {
    const env = await freshEnv();
    mockedActiveProjectId = env.pid;
    await model(env);
    const id = JSON.parse(text(await env.tools.deploymentsCreateTool.execute({ model: "flower-net" }, ctx()))).id as string;
    const result = await env.tools.deploymentsCheckTool.execute({ deployment: id }, ctx());
    expect(result.isError).toBeFalsy();
    const report = JSON.parse(text(result));
    expect(report).toMatchObject({ passed: true, runsOn: "TensorFlow.js" });
    expect(report.checks.map((c: { check: string }) => c.check)).toEqual(expect.arrayContaining(["Loads in the runtime", "Reproduces the Studio's answers"]));
    expect(report.buildKB).toBeGreaterThan(10);
    expect(hub.createRepo).not.toHaveBeenCalled();
    expect(env.records.getDeployment(env.pid, id)!.releases).toHaveLength(0);
  });

  it("publishes to a static Space with the connection kept in this browser, and says where it is live", async () => {
    const env = await freshEnv();
    mockedActiveProjectId = env.pid;
    await env.token.setHfSignIn({ token: "hf_oauth", expiresAt: Date.now() + 3600_000, scopes: ["openid", "profile", "contribute-repos"], account: { name: "ana-ml" } });
    await model(env);
    const id = JSON.parse(text(await env.tools.deploymentsCreateTool.execute({ model: "flower-net" }, ctx()))).id as string;
    const result = await env.tools.deploymentsPublishTool.execute({ deployment: id, destination: "huggingface-space" }, ctx());
    expect(result.isError).toBeFalsy();
    const said = JSON.parse(text(result));
    expect(said).toMatchObject({ sentTo: "a Hugging Face Space", url: expect.stringContaining("hf.space") });
    expect(hub.createRepo).toHaveBeenCalledTimes(1);
    expect(env.records.stateOf(env.records.getDeployment(env.pid, id)!)).toBe("published");
    expect(JSON.parse(text(await env.tools.deploymentsListTool.execute({}, ctx())))[0].live[0]).toMatchObject({ place: "huggingface-space" });
  });

  it("cannot sign in for the person: with no connection it publishes nothing and says where to connect", async () => {
    const env = await freshEnv();
    mockedActiveProjectId = env.pid;
    await model(env);
    const id = JSON.parse(text(await env.tools.deploymentsCreateTool.execute({ model: "flower-net" }, ctx()))).id as string;
    const result = await env.tools.deploymentsPublishTool.execute({ deployment: id, destination: "huggingface-space" }, ctx());
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/Hugging Face is not connected\..*Nothing was published.*Deployment → Publish/);
    expect(hub.createRepo).not.toHaveBeenCalled();
    const noApp = await env.tools.deploymentsPublishTool.execute({ deployment: id, destination: "huggingface-app" }, ctx());
    expect(noApp.isError).toBe(true);
    expect(text(noApp)).toMatch(/Choose which app/);
  });

  it("classifies its tools by what they do: reading and checking are free, making a record asks like an edit, publishing asks like running code", async () => {
    const { TOOL_CLASSIFICATION } = await import("../../lib/copilot/tools/index");
    expect(TOOL_CLASSIFICATION).toMatchObject({ deployments_list: "read_only", deployments_get: "read_only", deployments_check: "read_only", deployments_create: "file_mutating", deployments_publish: "execution" });
  });
});
