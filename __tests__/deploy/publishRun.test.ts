// What pressing Publish does to a deployment's records: the release is stored at the destination, becomes the one that is live, and is kept when older ones
// are let go (a rollback can always be sent again); a site that was taken down is no longer published; a build that only went to the project folder or a
// download never counts as published. The hosts are stand-ins; the records are the project's real ones.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as tf from "@tensorflow/tfjs";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadPythonRuntime } from "@/lib/deploy/bundle/runtimeFiles";
import { runChecks } from "@/lib/deploy/checks/run";
import { defaultAppSpec } from "@/lib/deploy/app/defaults";
import { builtBundle, runtimeDir } from "./helpers";

// These build bundles, and one of them compiles TypeScript: with the whole suite running at once they take longer than the default five seconds.
vi.setConfig({ testTimeout: 60_000 });

const hub = vi.hoisted(() => ({
  createRepo: vi.fn(async () => ({ repoUrl: "x", id: "i" })),
  commit: vi.fn(async () => ({ commit: { oid: "abc", url: "https://huggingface.co/c/abc" }, hookOutput: "" })),
  listFiles: vi.fn(async function* () {}),
  deleteRepo: vi.fn(async () => undefined),
}));
vi.mock("@huggingface/hub", () => hub);

const account = vi.hoisted(() => ({ bumpCounter: vi.fn(), logActivity: vi.fn(), getGitHubCredentials: vi.fn(() => ({ token: "ghp_x", username: "ana", authorName: "", authorEmail: "", remoteUrl: "", corsProxy: "" })) }));
vi.mock("@/lib/account-store", () => account);

const github = vi.hoisted(() => ({
  inspectGitHubToken: vi.fn(async () => ({ login: "Ana-ML", scopes: ["repo"] })),
  publishGitHubPages: vi.fn(async (input: { owner: string; repo: string }) => ({ repoUrl: `https://github.com/${input.owner}/${input.repo}`, siteUrl: `https://ana-ml.github.io/${input.repo}/`, commitUrl: "https://github.com/c" })),
  unpublishGitHubPages: vi.fn(async () => undefined),
}));
vi.mock("@/lib/deploy/publish/github", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/deploy/publish/github")>()), ...github }));

const folder = vi.hoisted(() => ({ writeBundleToProjectFolder: vi.fn(async (_p: string, name: string) => ({ path: `deploy/${name}` })), projectFolderOpen: vi.fn(() => true), folderNameOf: (n: string) => n }));
vi.mock("@/lib/deploy/publish/projectFolder", () => folder);

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("@/lib/project-store");
  const records = await import("@/lib/deploy/records");
  const run = await import("@/lib/deploy/publish/run");
  const token = await import("@/lib/huggingface/token");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  const model = projectStore.upsertAsset({ type: "modelArtifact", name: "churn-net", status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
  const deployment = records.ensureDeployment("proj-1", { modelAssetId: model.id, modelName: "churn-net" })!;
  const context = { projectId: "proj-1", deploymentId: deployment.asset.id, modelHash: "sha256-m", app: { ...defaultAppSpec({ version: 1, input: { kind: "tensor", shape: [1], dtype: "float32" }, outputs: [] }, "Churn net"), card: { summary: "", intendedUse: "", limits: "", license: "MIT" } } };
  return { projectStore, records, run, token, context };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function sendable(kind: "binary" | "softmax" = "binary") {
  const { bundle } = await builtBundle(kind);
  const report = await runChecks({ bundle, tf, findings: [] });
  return { kind: "build" as const, bundle, report };
}
const signIn = (env: Env, expiresIn = 3600_000) => env.token.setHfSignIn({ token: "hf_oauth", expiresAt: Date.now() + expiresIn, scopes: ["openid", "profile", "contribute-repos"], account: { name: "ana-ml" } });
const current = (env: Env) => env.records.getDeployment("proj-1", env.context.deploymentId)!;

describe("publishing to Hugging Face", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
    for (const mock of [hub.createRepo, hub.commit, hub.deleteRepo, account.bumpCounter, account.logActivity]) mock.mockClear();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
    vi.unstubAllGlobals();
  });

  it("stores the release at the destination, makes it the live one, records where and how, and counts one deployment", async () => {
    const env = await freshEnv();
    await signIn(env);
    const what = await sendable();
    const publication = await env.run.publishToHuggingFace(env.context, what);
    expect(publication).toMatchObject({ destination: "huggingface-space", target: "ana-ml/churn-net", url: "https://ana-ml-churn-net.hf.space", connection: "signin", account: "ana-ml" });
    const deployment = current(env);
    expect(deployment.publications["huggingface-space"]?.releaseId).toBe(publication.releaseId);
    const release = deployment.releases.find((r) => r.id === publication.releaseId)!;
    expect(release).toMatchObject({ destination: "huggingface-space", bundleHash: what.bundle.hash, url: "https://ana-ml-churn-net.hf.space" });
    expect(release.publishedAt).toBeGreaterThan(0);
    expect(env.records.stateOf(deployment)).toBe("published");
    expect(account.bumpCounter).toHaveBeenCalledTimes(1);
    expect(account.bumpCounter).toHaveBeenCalledWith("modelsDeployed");
    expect(hub.createRepo).toHaveBeenCalledTimes(1);
  });

  it("publishing again to the same place updates it, keeps the live release and the one before it, and counts again", async () => {
    const env = await freshEnv();
    await signIn(env);
    const first = await env.run.publishToHuggingFace(env.context, await sendable("binary"));
    const second = await env.run.publishToHuggingFace(env.context, await sendable("softmax"));
    expect(hub.createRepo).toHaveBeenCalledTimes(1);
    expect(second.target).toBe(first.target);
    expect(second.releaseId).not.toBe(first.releaseId);
    const deployment = current(env);
    expect(deployment.releases.filter((r) => r.destination === "huggingface-space").map((r) => r.id).sort()).toEqual([first.releaseId, second.releaseId].sort());
    expect(env.records.stateOf(deployment)).toBe("published");
    expect(account.bumpCounter).toHaveBeenCalledTimes(2);
  });

  it("rolls back by sending an earlier release again: it becomes the live one, and nothing is counted as a new deployment", async () => {
    const env = await freshEnv();
    await signIn(env);
    const first = await env.run.publishToHuggingFace(env.context, await sendable("binary"));
    const second = await env.run.publishToHuggingFace(env.context, await sendable("softmax"));
    account.bumpCounter.mockClear();
    const firstRelease = current(env).releases.find((r) => r.id === first.releaseId)!;
    const rolled = await env.run.publishToHuggingFace(env.context, { kind: "release", release: firstRelease });
    expect(rolled.releaseId).toBe(first.releaseId);
    expect(current(env).publications["huggingface-space"]?.releaseId).toBe(first.releaseId);
    expect(account.bumpCounter).not.toHaveBeenCalled();
    // The rolled-back release is now the current one, and the one it replaced is the one before it.
    const storage = await import("@/lib/deploy/storage");
    const releases = current(env).releases.filter((r) => r.destination === "huggingface-space");
    expect(storage.roleOf(releases, releases.find((r) => r.id === first.releaseId)!)).toBe("Current release");
    expect(storage.roleOf(releases, releases.find((r) => r.id === second.releaseId)!)).toBe("Previous release");
    // What was sent is what the release held.
    const operations = (hub.commit.mock.calls.at(-1) as unknown as [{ operations: { path: string }[] }])[0].operations;
    expect(operations.map((o) => o.path)).toContain("model/model.json");
  });

  it("never lets trimming drop what is live, however old it is", async () => {
    const env = await freshEnv();
    await signIn(env);
    const first = await env.run.publishToHuggingFace(env.context, await sendable("binary"));
    const second = await env.run.publishToHuggingFace(env.context, await sendable("softmax"));
    // Roll back to the first: it is live now, and older than the second.
    await env.run.publishToHuggingFace(env.context, { kind: "release", release: current(env).releases.find((r) => r.id === first.releaseId)! });
    // A policy that keeps one release per place keeps the live one, not the newest built.
    const dropped = await env.records.trimReleases("proj-1", env.context.deploymentId, { publishedPerDestination: 1, unpublishedBuilds: 1 });
    expect(dropped.map((r) => r.id)).toEqual([second.releaseId]);
    const kept = current(env).releases.map((r) => r.id);
    expect(kept).toContain(first.releaseId);
    expect(kept).not.toContain(second.releaseId);
  });

  it("refuses with the way forward when there is no connection, or the sign-in has expired, and records nothing", async () => {
    const env = await freshEnv();
    const what = await sendable();
    await expect(env.run.publishToHuggingFace(env.context, what)).rejects.toMatchObject({ name: "HfPublishError", code: "token-rejected", fix: expect.stringContaining("Sign in with Hugging Face") });
    await signIn(env, -1000);
    await expect(env.run.publishToHuggingFace(env.context, what)).rejects.toMatchObject({ code: "token-rejected", message: expect.stringContaining("expired"), fix: "Sign in again." });
    expect(hub.createRepo).not.toHaveBeenCalled();
    expect(current(env).publications).toEqual({});
    expect(current(env).releases.filter((r) => r.destination === "huggingface-space")).toEqual([]);
  });

  it("asks a pasted token whose it is, once, and keeps the answer", async () => {
    const env = await freshEnv();
    await env.token.setHfToken("hf_pasted", true);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ name: "ana-ml", auth: { accessToken: { role: "write" } } })));
    vi.stubGlobal("fetch", fetchMock);
    const publication = await env.run.publishToHuggingFace(env.context, await sendable());
    expect(publication).toMatchObject({ target: "ana-ml/churn-net", connection: "token" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await env.token.getHfConnection())?.account?.name).toBe("ana-ml");
    await env.run.publishToHuggingFace(env.context, await sendable("softmax"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("takes the Space down, and the deployment is no longer published; its releases stay to publish again", async () => {
    const env = await freshEnv();
    await signIn(env);
    const publication = await env.run.publishToHuggingFace(env.context, await sendable());
    await env.run.unpublishFromHuggingFace(env.context);
    expect(hub.deleteRepo).toHaveBeenCalledWith({ repo: { type: "space", name: "ana-ml/churn-net" }, accessToken: "hf_oauth" });
    expect(current(env).publications).toEqual({});
    expect(env.records.stateOf(current(env))).not.toBe("published");
    expect(current(env).releases.some((r) => r.id === publication.releaseId)).toBe(true);
  });

  it("publishes the model itself as a repository: the model files and card only, recorded beside the Space, and never counted as the site being published", async () => {
    const env = await freshEnv();
    await signIn(env);
    const publication = await env.run.publishToHuggingFaceModel(env.context, await sendable());
    expect(hub.createRepo).toHaveBeenCalledWith({ repo: { type: "model", name: "ana-ml/churn-net" }, accessToken: "hf_oauth", visibility: "public" });
    const sent = (hub.commit.mock.calls[0] as unknown as [{ operations: { path: string }[] }])[0].operations.map((o) => o.path);
    expect(sent).toEqual(expect.arrayContaining(["README.md", "dlway.json", "model/model.json"]));
    expect(sent).not.toContain("index.html");
    expect(sent).not.toContain("runtime/dlway-runtime.js");
    expect(publication).toMatchObject({ destination: "huggingface-model", target: "ana-ml/churn-net", url: "https://huggingface.co/ana-ml/churn-net", connection: "signin" });
    expect(env.records.stateOf(current(env))).not.toBe("published");
    expect(account.bumpCounter).toHaveBeenCalledWith("modelsDeployed");
    await env.run.unpublishFromHuggingFaceModel(env.context);
    expect(hub.deleteRepo).toHaveBeenCalledWith({ repo: { type: "model", name: "ana-ml/churn-net" }, accessToken: "hf_oauth" });
    expect(current(env).publications).toEqual({});
  });

  it("makes a model repository from a new build, not from an earlier release", async () => {
    const env = await freshEnv();
    await signIn(env);
    const first = await env.run.publishToHuggingFace(env.context, await sendable());
    const release = current(env).releases.find((r) => r.id === first.releaseId)!;
    await expect(env.run.publishToHuggingFaceModel(env.context, { kind: "release", release })).rejects.toMatchObject({ code: "failed", message: expect.stringContaining("new build") });
    expect(hub.createRepo).toHaveBeenCalledTimes(1);
  });

  it("keeps the record when the host will not take it down, and points at the page where the person can", async () => {
    const env = await freshEnv();
    await signIn(env);
    await env.run.publishToHuggingFace(env.context, await sendable());
    hub.deleteRepo.mockRejectedValueOnce(Object.assign(new Error("forbidden"), { statusCode: 403 }));
    await expect(env.run.unpublishFromHuggingFace(env.context)).rejects.toMatchObject({ code: "cannot-delete", link: "https://huggingface.co/spaces/ana-ml/churn-net/settings" });
    expect(current(env).publications["huggingface-space"]).toBeDefined();
  });
});

describe("publishing a Python app", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
    for (const mock of [hub.createRepo, hub.commit, hub.deleteRepo, github.publishGitHubPages, account.bumpCounter]) mock.mockClear();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });
  const withPython = async (env: Env) => ({ ...env.context, python: await loadPythonRuntime(async (path) => new Uint8Array(await readFile(join(runtimeDir, path)))) });
  const sentPaths = () => (hub.commit.mock.calls.at(-1) as unknown as [{ operations: { path: string }[] }])[0].operations.map((o) => o.path);

  it("makes a Gradio Space from the Gradio app and records which app it holds; the deployment counts as published", async () => {
    const env = await freshEnv();
    await signIn(env);
    const publication = await env.run.publishToHuggingFaceApp(await withPython(env), await sendable(), { target: "gradio" });
    expect(hub.createRepo).toHaveBeenCalledWith(expect.objectContaining({ repo: { type: "space", name: "ana-ml/churn-net-gradio" }, sdk: "gradio" }));
    expect(sentPaths()).toEqual(expect.arrayContaining(["app.py", "dlway_runtime.py", "selftest.py", "requirements.txt", "README.md", "model/model.json"]));
    expect(sentPaths()).not.toContain("index.html");
    expect(publication).toMatchObject({ destination: "huggingface-app", variant: "gradio", target: "ana-ml/churn-net-gradio", url: "https://ana-ml-churn-net-gradio.hf.space" });
    expect(env.records.stateOf(current(env))).toBe("published");
    // The same Space again is an update; another app makes another Space name and a new Space.
    await env.run.publishToHuggingFaceApp(await withPython(env), await sendable("softmax"), { target: "gradio" });
    expect(hub.createRepo).toHaveBeenCalledTimes(1);
  });

  it("records what runs the model in the app that is live, so a Keras app can be offered the switch to ONNX Runtime and nothing changes under it by itself", async () => {
    const env = await freshEnv();
    await signIn(env);
    const python = await withPython(env);
    // Made from the TensorFlow.js bundle: Keras.
    const keras = await env.run.publishToHuggingFaceApp(python, await sendable(), { target: "gradio" });
    expect(keras.runsOn).toBe("keras");
    expect(sentPaths()).toContain("model/model.json");
    // Made from the ONNX bundle the Studio passes along once the export has passed: ONNX Runtime, no TensorFlow.
    const { bundle } = await builtBundle("binary", "onnx");
    const onnx = await env.run.publishToHuggingFaceApp({ ...python, variants: { python: bundle } }, await sendable(), { target: "gradio" });
    expect(onnx.runsOn).toBe("onnx");
    expect(sentPaths()).toContain("model/model.onnx");
    expect(sentPaths()).not.toContain("model/model.json");
    expect(current(env).publications["huggingface-app"]?.runsOn).toBe("onnx");
  });

  it("makes Streamlit and the API Docker Spaces, each with its Dockerfile", async () => {
    const env = await freshEnv();
    await signIn(env);
    await env.run.publishToHuggingFaceApp(await withPython(env), await sendable(), { target: "api" });
    expect(hub.createRepo).toHaveBeenLastCalledWith(expect.objectContaining({ sdk: "docker" }));
    expect(sentPaths()).toEqual(expect.arrayContaining(["api.py", "Dockerfile"]));
    const readme = await ((hub.commit.mock.calls.at(-1) as unknown as [{ operations: { path: string; content: Blob }[] }])[0].operations.find((o) => o.path === "README.md")!.content.text());
    expect(readme).toContain("app_port: 8000");
  });

  it("asks which app before it does anything, and needs the Python runtime and a model Python can run", async () => {
    const env = await freshEnv();
    await signIn(env);
    await expect(env.run.publishToHuggingFaceApp(await withPython(env), await sendable(), {})).rejects.toMatchObject({ message: expect.stringContaining("Choose which app") });
    await expect(env.run.publishToHuggingFaceApp(env.context, await sendable(), { target: "gradio" })).rejects.toMatchObject({ message: expect.stringContaining("Python runtime has not loaded") });
    const release = { kind: "release" as const, release: (await (async () => { await env.run.publishToHuggingFace(env.context, await sendable()); return current(env).releases[0]; })()) };
    await expect(env.run.publishToHuggingFaceApp(await withPython(env), release, { target: "gradio" })).rejects.toMatchObject({ message: expect.stringContaining("new build") });
    expect(hub.createRepo).toHaveBeenCalledTimes(1); // the static Space above, and nothing for the three refused calls
  });

  it("deletes the Space it made", async () => {
    const env = await freshEnv();
    await signIn(env);
    await env.run.publishToHuggingFaceApp(await withPython(env), await sendable(), { target: "gradio" });
    await env.run.unpublishFromHuggingFaceApp(env.context);
    expect(hub.deleteRepo).toHaveBeenCalledWith({ repo: { type: "space", name: "ana-ml/churn-net-gradio" }, accessToken: "hf_oauth" });
    expect(current(env).publications).toEqual({});
  });

  it("pushes the Streamlit app to a repository with no Pages, for Streamlit Community Cloud", async () => {
    const env = await freshEnv();
    const publication = await env.run.publishToGitHubRepo(await withPython(env), await sendable());
    const pushed = github.publishGitHubPages.mock.calls.at(-1)![0] as unknown as { pages: boolean; repo: string; files: { path: string }[] };
    expect(pushed).toMatchObject({ pages: false, repo: "churn-net-streamlit" });
    expect(pushed.files.map((f) => f.path)).toEqual(expect.arrayContaining(["streamlit_app.py", "requirements.txt", "dlway_runtime.py"]));
    expect(publication).toMatchObject({ destination: "github-repo", variant: "streamlit", target: "Ana-ML/churn-net-streamlit", url: "https://github.com/Ana-ML/churn-net-streamlit" });
    // The app is not running anywhere until the person finishes on Streamlit's page, so the deployment is not "published" yet.
    expect(env.records.stateOf(current(env))).not.toBe("published");
  });
});

describe("publishing elsewhere", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
    for (const mock of [github.publishGitHubPages, github.unpublishGitHubPages, account.bumpCounter]) mock.mockClear();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("GitHub Pages: uses the token already in Settings, names the repository from the page's title, and records the site", async () => {
    const env = await freshEnv();
    const publication = await env.run.publishToGitHubPages(env.context, await sendable());
    expect(github.publishGitHubPages).toHaveBeenCalledWith(expect.objectContaining({ token: "ghp_x", owner: "Ana-ML", repo: "churn-net", update: false }));
    expect(publication).toMatchObject({ destination: "github-pages", target: "Ana-ML/churn-net", url: "https://ana-ml.github.io/churn-net/", connection: "token" });
    expect(env.records.stateOf(current(env))).toBe("published");
    await env.run.publishToGitHubPages(env.context, await sendable("softmax"));
    expect(github.publishGitHubPages).toHaveBeenLastCalledWith(expect.objectContaining({ update: true }));
  });

  it("GitHub Pages: switches Pages off, and the deployment is no longer published", async () => {
    const env = await freshEnv();
    await env.run.publishToGitHubPages(env.context, await sendable());
    await env.run.unpublishFromGitHubPages(env.context);
    expect(github.unpublishGitHubPages).toHaveBeenCalledWith({ token: "ghp_x", owner: "Ana-ML", repo: "churn-net" });
    expect(current(env).publications).toEqual({});
  });

  it("GitHub Pages: says to add a token in Settings when there is none", async () => {
    const env = await freshEnv();
    account.getGitHubCredentials.mockReturnValueOnce({ token: "  ", username: "", authorName: "", authorEmail: "", remoteUrl: "", corsProxy: "" });
    await expect(env.run.publishToGitHubPages(env.context, await sendable())).rejects.toMatchObject({ code: "token-rejected", fix: expect.stringContaining("Settings") });
  });

  it("the project folder: written as deploy/<name>, recorded, and not counted as published or as a deployment", async () => {
    const env = await freshEnv();
    const publication = await env.run.publishToProjectFolder(env.context, await sendable());
    expect(folder.writeBundleToProjectFolder).toHaveBeenCalledWith("proj-1", "churn-net", expect.any(Array));
    expect(publication).toMatchObject({ destination: "project-folder", url: "deploy/churn-net" });
    expect(env.records.stateOf(current(env))).not.toBe("published");
    expect(account.bumpCounter).not.toHaveBeenCalled();
  });
});
