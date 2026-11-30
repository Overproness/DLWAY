// deploy.publish: the step that sends a deployment's newest build to where it is live, after a quality gate approves. Hugging Face is stood in for by the library's own calls, so what is
// checked is what the step does: what it builds, when it refuses, what it asks a person, what it records, and that a failure leaves what is live as it was.

import "fake-indexeddb/auto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { realModelParts } from "../../helpers/realModel";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { PublishAdapterConfig } from "../../../lib/pipelines/adapters/publishAdapter";

const hub = vi.hoisted(() => ({
  createRepo: vi.fn(async () => ({ repoUrl: "x", id: "i" })),
  commit: vi.fn(async () => ({ commit: { oid: "abc", url: "https://huggingface.co/c/abc" }, hookOutput: "" })),
  listFiles: vi.fn(async function* () {}),
  deleteRepo: vi.fn(async () => undefined),
}));
vi.mock("@huggingface/hub", () => hub);

const account = vi.hoisted(() => ({ bumpCounter: vi.fn(), logActivity: vi.fn(), getGitHubCredentials: vi.fn(() => ({ token: "", username: "", authorName: "", authorEmail: "", remoteUrl: "", corsProxy: "" })) }));
vi.mock("@/lib/account-store", () => account);

// Whether anybody started the run by hand: a test says.
const runs = vi.hoisted(() => ({ attended: true }));
vi.mock("../../../lib/pipelines/runs/store", () => ({ getRun: vi.fn(async () => (runs.attended ? undefined : { triggerContext: { scheduled: true } })) }));

const runtimeDir = join(process.cwd(), "public", "deploy-runtime");
const deployRuntimeReader = async (path: string) => new Uint8Array(await readFile(join(runtimeDir, path)));

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const browserModels = await import("../../../lib/ml/browserModels");
  const records = await import("../../../lib/deploy/records");
  const token = await import("../../../lib/huggingface/token");
  const approvals = await import("../../../lib/pipelines/runtime/publishApprovals");
  const { publishAdapter } = await import("../../../lib/pipelines/adapters/publishAdapter");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  return { projectStore, browserModels, records, token, approvals, publishAdapter };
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

async function registerModel(env: Env, name = "flower-net", artifact: ModelArtifactFile = classifier): Promise<{ ref: ArtifactReference; assetId: string }> {
  const registered = await env.browserModels.registerBrowserModel("proj-1", { ...artifact, modelName: name, savedAt: new Date(Date.now() + Math.random() * 1000).toISOString() }, { reuseExisting: false });
  return { ref: { kind: "ModelArtifact", projectId: "proj-1", assetId: registered!.asset.id }, assetId: registered!.asset.id };
}

function decisionRef(env: Env, metadata: Record<string, unknown>): ArtifactReference {
  const asset = env.projectStore.upsertAsset({ type: "gateDecision", name: "decision", status: "ready", module: "modelBuilder", inputs: [], metadata }, "proj-1")!;
  return { kind: "Decision", projectId: "proj-1", assetId: asset.id };
}

const config = (deploymentId: string, extra: Partial<PublishAdapterConfig> = {}): PublishAdapterConfig => ({ projectId: "proj-1", deploymentId, destination: "huggingface-space", ...extra });
const ctxFor = (c: PublishAdapterConfig, inputs: Record<string, ArtifactReference> = {}): ExecuteContext<PublishAdapterConfig> => ({
  projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config: c, inputs, runtimeServices: { deployRuntimeReader },
});
const signIn = (env: Env, expiresIn = 3600_000) => env.token.setHfSignIn({ token: "hf_oauth", expiresAt: Date.now() + expiresIn, scopes: ["openid", "profile", "contribute-repos"], account: { name: "ana-ml" } });

/** A deployment of a registered model, as the Deployment section makes it. */
async function deployed(env: Env, name = "flower-net") {
  const model = await registerModel(env, name);
  const deployment = env.records.ensureDeployment("proj-1", { modelAssetId: model.assetId, modelName: name })!;
  return { model, deployment };
}

describe("deploy.publish", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
    runs.attended = true;
    hub.createRepo.mockClear();
    hub.commit.mockClear();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("is a step that reaches outside the project: never retried, never reused from a cache", async () => {
    const env = await freshEnv();
    expect(env.publishAdapter).toMatchObject({ operationId: "deploy.publish", sideEffects: "external-write", capabilities: { retries: false, deterministicCaching: false } });
    expect(env.publishAdapter.cacheResult).toBeFalsy();
  });

  it("publishes a deployment's build to a static Space, records the release, and hands on a reference to the deployment with the address", async () => {
    const env = await freshEnv();
    await signIn(env);
    const { model, deployment } = await deployed(env);
    const result = await env.publishAdapter.execute(ctxFor(config(deployment.asset.id), { model: model.ref }));
    expect(result.reason).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(hub.createRepo).toHaveBeenCalledTimes(1);
    const paths = (hub.commit.mock.calls.at(-1) as unknown as [{ operations: { path: string }[] }])[0].operations.map((o) => o.path);
    expect(paths).toEqual(expect.arrayContaining(["index.html", "dlway.json", "model/model.json"]));
    expect(result.outputs.package).toMatchObject({ kind: "DeploymentPackage", assetId: deployment.asset.id, producedByOperationId: "deploy.publish", label: expect.stringContaining("hf.space") });
    const after = env.records.getDeployment("proj-1", deployment.asset.id)!;
    expect(after.publications["huggingface-space"]).toMatchObject({ target: expect.stringMatching(/^ana-ml\//), connection: "signin" });
    expect(after.releases[0]).toMatchObject({ destination: "huggingface-space", checks: { ok: true } });
    expect(env.records.stateOf(after)).toBe("published");
  });

  it("puts a newer model in the deployment's place, only once it has been published", async () => {
    const env = await freshEnv();
    await signIn(env);
    const { deployment } = await deployed(env);
    const newer = await registerModel(env, "flower-net");
    expect(newer.assetId).not.toBe(deployment.modelAssetId);
    const result = await env.publishAdapter.execute(ctxFor(config(deployment.asset.id), { model: newer.ref }));
    expect(result.ok).toBe(true);
    expect(env.records.getDeployment("proj-1", deployment.asset.id)!.modelAssetId).toBe(newer.assetId);
  });

  it("builds the deployment's own model again when none is connected", async () => {
    const env = await freshEnv();
    await signIn(env);
    const { deployment } = await deployed(env);
    const result = await env.publishAdapter.execute(ctxFor(config(deployment.asset.id)));
    expect(result.ok).toBe(true);
    expect(env.records.getDeployment("proj-1", deployment.asset.id)!.modelAssetId).toBe(deployment.modelAssetId);
  });

  it("publishes nothing when the quality gate rejected the model, or approved another", async () => {
    const env = await freshEnv();
    await signIn(env);
    const { model, deployment } = await deployed(env);
    const rejected = await env.publishAdapter.execute(ctxFor(config(deployment.asset.id), { model: model.ref, decision: decisionRef(env, { approved: false, summary: "accuracy 0.71 < 0.9", modelAssetId: model.assetId }) }));
    expect(rejected).toMatchObject({ ok: false, reason: expect.stringContaining("quality gate rejected this model") });
    const other = await env.publishAdapter.execute(ctxFor(config(deployment.asset.id), { model: model.ref, decision: decisionRef(env, { approved: true, modelAssetId: "someone-else" }) }));
    expect(other).toMatchObject({ ok: false, reason: expect.stringContaining("different model") });
    expect(hub.createRepo).not.toHaveBeenCalled();
    expect(hub.commit).not.toHaveBeenCalled();
    const approved = await env.publishAdapter.execute(ctxFor(config(deployment.asset.id), { model: model.ref, decision: decisionRef(env, { approved: true, modelAssetId: model.assetId }) }));
    expect(approved.ok).toBe(true);
  });

  it("stops, unasked, when nobody started the run and Hugging Face is not connected, and says to paste a token", async () => {
    const env = await freshEnv();
    runs.attended = false;
    const { model, deployment } = await deployed(env);
    const asked = vi.fn();
    env.approvals.setSignInHandler(async (request) => (asked(request), { signedIn: true }));
    const result = await env.publishAdapter.execute(ctxFor(config(deployment.asset.id), { model: model.ref }));
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/Hugging Face is not connected\.[\s\S]*Nothing was published[\s\S]*Paste a token/) });
    expect(asked).not.toHaveBeenCalled();
    expect(hub.createRepo).not.toHaveBeenCalled();
  });

  it("uses a token that was pasted, which does not run out, in a run nobody started", async () => {
    const env = await freshEnv();
    runs.attended = false;
    await env.token.setHfToken("hf_pasted", true, { name: "ana-ml" });
    const { model, deployment } = await deployed(env);
    const result = await env.publishAdapter.execute(ctxFor(config(deployment.asset.id), { model: model.ref }));
    expect(result.ok).toBe(true);
    expect(env.records.getDeployment("proj-1", deployment.asset.id)!.publications["huggingface-space"]).toMatchObject({ connection: "token" });
    expect(result.note).toMatch(/^Unattended\./);
  });

  it("asks for a click to sign in again when somebody is there and the sign-in has run out, and goes on when they do", async () => {
    const env = await freshEnv();
    await signIn(env, -1000);
    const { model, deployment } = await deployed(env);
    const asked = vi.fn();
    env.approvals.setSignInHandler(async (request) => {
      asked(request);
      await signIn(env);
      return { signedIn: true };
    });
    const result = await env.publishAdapter.execute(ctxFor(config(deployment.asset.id), { model: model.ref }));
    expect(asked).toHaveBeenCalledWith(expect.objectContaining({ service: "huggingface", reason: "The Hugging Face sign-in has run out.", what: "flower-net" }));
    expect(result.ok).toBe(true);
    // Asked, and not signed in: nothing is sent.
    const again = await freshEnv();
    await signIn(again, -1000);
    const second = await deployed(again);
    again.approvals.setSignInHandler(async () => ({ signedIn: false }));
    const refused = await again.publishAdapter.execute(ctxFor(config(second.deployment.asset.id), { model: second.model.ref }));
    expect(refused).toMatchObject({ ok: false, reason: expect.stringContaining("sign-in has run out") });
  });

  it("publishes nothing when the model cannot be deployed, and leaves what is live as it was", async () => {
    const env = await freshEnv();
    await signIn(env);
    const { deployment } = await deployed(env);
    // A model that did not say what it takes: nothing to build a page from.
    const odd = await registerModel(env, "odd", { ...classifier, modality: { input: "unknown", output: "unknown" }, featureNames: undefined, classNames: undefined, inputShape: [2] });
    const result = await env.publishAdapter.execute(ctxFor(config(deployment.asset.id), { model: odd.ref }));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/Nothing was published, and the page that is live is unchanged/);
    expect(hub.createRepo).not.toHaveBeenCalled();
    expect(env.records.getDeployment("proj-1", deployment.asset.id)!.modelAssetId).toBe(deployment.modelAssetId);
  });

  it("says what Hugging Face said when publishing fails, with what to do, and keeps the deployment on its model", async () => {
    const env = await freshEnv();
    await signIn(env);
    const { deployment } = await deployed(env);
    const newer = await registerModel(env);
    hub.createRepo.mockRejectedValueOnce(Object.assign(new Error("Forbidden"), { statusCode: 403 }));
    const result = await env.publishAdapter.execute(ctxFor(config(deployment.asset.id), { model: newer.ref }));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/Publishing to a Hugging Face Space failed/);
    expect(result.reason).toMatch(/The page that is live is unchanged/);
    expect(env.records.getDeployment("proj-1", deployment.asset.id)!.modelAssetId).toBe(deployment.modelAssetId);
  });

  it("is checked before it runs: a deployment that exists, of a model that was trained, and an app named for a Python Space", async () => {
    const env = await freshEnv();
    const problem = async (c: PublishAdapterConfig) => (await env.publishAdapter.validate(c)).issues.map((i) => i.message).join(" | ");
    expect(await problem(config(""))).toMatch(/Choose the deployment/);
    expect(await problem(config("gone"))).toMatch(/no longer in the project/);
    const { deployment } = await deployed(env);
    expect(await problem(config(deployment.asset.id))).toBe("");
    expect(await problem(config(deployment.asset.id, { destination: "huggingface-app" }))).toMatch(/Choose which app/);
    expect(await problem(config(deployment.asset.id, { destination: "huggingface-app", app: "gradio" }))).toBe("");
    const hubDeployment = env.records.ensureHubDeployment("proj-1", { source: { modelId: "a/b", task: "text-classification" } as never })!;
    expect(await problem(config(hubDeployment.asset.id))).toMatch(/published from the Deployment section/);
  });
});

// ── After sending it: is it up, and if not, put the earlier release back ─────────────────────────

/** What the Hugging Face API says about a Space, one answer per question; the last one repeats. */
function spaceStages(...answers: (string | Error | { status: number })[]) {
  let asked = 0;
  const fetchImpl = vi.fn(async (): Promise<Response> => {
    const answer = answers[Math.min(asked++, answers.length - 1)];
    if (answer instanceof Error) throw answer;
    if (typeof answer === "object" && "status" in answer) return new Response("{}", { status: answer.status });
    return new Response(JSON.stringify({ runtime: { stage: answer, ...(answer === "BUILD_ERROR" ? { errorMessage: "requirements.txt not found" } : {}) } }), { status: 200 });
  });
  return { fetchImpl, asked: () => asked };
}
const verified = (deploymentId: string, onUnhealthy?: "keep" | "rollBack", services: Record<string, unknown> = {}): ExecuteContext<PublishAdapterConfig> => ({
  ...ctxFor({ ...config(deploymentId), verify: { waitSeconds: 30, ...(onUnhealthy ? { onUnhealthy } : {}) } }),
  runtimeServices: { deployRuntimeReader, healthIntervalMs: 5000, healthSleep: async () => {}, ...services },
});

describe("deploy.publish, checked after it is sent", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
    runs.attended = true;
    hub.createRepo.mockClear();
    hub.commit.mockClear();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("ends when the place says it is running, saying so", async () => {
    const env = await freshEnv();
    await signIn(env);
    const { deployment } = await deployed(env);
    const stages = spaceStages("RUNNING");
    const result = await env.publishAdapter.execute(verified(deployment.asset.id, undefined, { healthFetch: stages.fetchImpl }));
    expect(result.reason).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(result.diagnostics.join(" ")).toContain("Checked: The Space is running.");
    expect(String((stages.fetchImpl.mock.calls[0] as unknown[])[0])).toMatch(/^https:\/\/huggingface\.co\/api\/spaces\/ana-ml\//);
  });

  it("keeps asking while the Space builds, and goes on when it is running", async () => {
    const env = await freshEnv();
    await signIn(env);
    const { deployment } = await deployed(env);
    const stages = spaceStages("BUILDING", "APP_STARTING", "RUNNING");
    const result = await env.publishAdapter.execute(verified(deployment.asset.id, undefined, { healthFetch: stages.fetchImpl }));
    expect(result.ok).toBe(true);
    expect(stages.asked()).toBe(3);
  });

  it("puts the release that was live before back when the new one fails to build, and fails the step with the reason", async () => {
    const env = await freshEnv();
    await signIn(env);
    const { deployment } = await deployed(env);
    const first = await env.publishAdapter.execute(ctxFor(config(deployment.asset.id)));
    expect(first.ok).toBe(true);
    const firstReleaseId = env.records.getDeployment("proj-1", deployment.asset.id)!.publications["huggingface-space"]!.releaseId;

    const newer = await registerModel(env);
    const stages = spaceStages("BUILD_ERROR");
    const commitsBefore = hub.commit.mock.calls.length;
    const result = await env.publishAdapter.execute({ ...verified(deployment.asset.id, "rollBack", { healthFetch: stages.fetchImpl }), inputs: { model: newer.ref } });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("the Space failed to build: requirements.txt not found");
    expect(result.reason).toContain("was put back, so what is live is what was there before");
    expect(result.diagnostics[0]).toMatch(/^Rolled back\. /);
    // the new one was sent, and then the earlier one was sent again
    expect(hub.commit.mock.calls.length - commitsBefore).toBe(2);
    const after = env.records.getDeployment("proj-1", deployment.asset.id)!;
    expect(after.publications["huggingface-space"]!.releaseId).toBe(firstReleaseId);
    // the deployment did not move to a model that did not work
    expect(after.modelAssetId).toBe(deployment.modelAssetId);
  });

  it("says there is nothing to go back to when it was the first release", async () => {
    const env = await freshEnv();
    await signIn(env);
    const { deployment } = await deployed(env);
    const result = await env.publishAdapter.execute(verified(deployment.asset.id, "rollBack", { healthFetch: spaceStages("RUNTIME_ERROR").fetchImpl }));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("There was no earlier release to put back, so it is still there.");
    expect(hub.commit).toHaveBeenCalledTimes(1);
  });

  it("leaves the new release where it is when told to, and still fails the step", async () => {
    const env = await freshEnv();
    await signIn(env);
    const { deployment } = await deployed(env);
    await env.publishAdapter.execute(ctxFor(config(deployment.asset.id)));
    const newer = await registerModel(env);
    const commitsBefore = hub.commit.mock.calls.length;
    const result = await env.publishAdapter.execute({ ...verified(deployment.asset.id, "keep", { healthFetch: spaceStages("CONFIG_ERROR").fetchImpl }), inputs: { model: newer.ref } });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("This step is set to leave it in place.");
    expect(hub.commit.mock.calls.length - commitsBefore).toBe(1);
  });

  it("is not a reason to take anything down when the question could not be answered", async () => {
    const env = await freshEnv();
    await signIn(env);
    const { deployment } = await deployed(env);
    const result = await env.publishAdapter.execute(verified(deployment.asset.id, "rollBack", { healthFetch: spaceStages(new Error("network down")).fetchImpl }));
    expect(result.ok).toBe(true);
    expect(result.diagnostics.join(" ")).toContain("Not confirmed up: Could not ask: network down");
    const rateLimited = await env.publishAdapter.execute({ ...verified(deployment.asset.id, "rollBack", { healthFetch: spaceStages({ status: 429 }).fetchImpl }), runId: "run-2", attemptId: "a2" });
    expect(rateLimited.ok).toBe(true);
    expect(rateLimited.diagnostics.join(" ")).toContain("Hugging Face answered 429");
  });

  it("says it had not finished, and does not call that broken, when the wait runs out", async () => {
    const env = await freshEnv();
    await signIn(env);
    const { deployment } = await deployed(env);
    const stages = spaceStages("BUILDING");
    const result = await env.publishAdapter.execute(verified(deployment.asset.id, "rollBack", { healthFetch: stages.fetchImpl }));
    expect(result.ok).toBe(true);
    expect(result.diagnostics.join(" ")).toContain("It had not finished when the wait ran out");
    expect(stages.asked()).toBe(7); // 30 s at one question every 5 s, and the first
  });

  it("asks nothing of a place with no service behind it", async () => {
    const health = await import("../../../lib/deploy/publish/health");
    expect(health.hasServiceToAsk("project-folder")).toBe(false);
    expect(health.hasServiceToAsk("github-repo")).toBe(false);
    expect(health.hasServiceToAsk("huggingface-model")).toBe(false);
    const never = vi.fn();
    expect(await health.checkHealth("project-folder", { target: "x", url: "y" }, { fetchImpl: never as never })).toMatchObject({ state: "unknown" });
    expect(never).not.toHaveBeenCalled();
  });

  it("reads GitHub Pages' own build states", async () => {
    const health = await import("../../../lib/deploy/publish/health");
    const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    const target = { target: "ana/site", url: "https://ana.github.io/site/" };
    expect((await health.checkHealth("github-pages", target, { fetchImpl: answer(200, { status: "built" }) })).state).toBe("healthy");
    expect((await health.checkHealth("github-pages", target, { fetchImpl: answer(200, { status: "building" }) })).state).toBe("pending");
    expect((await health.checkHealth("github-pages", target, { fetchImpl: answer(404, {}) })).state).toBe("pending");
    const errored = await health.checkHealth("github-pages", target, { fetchImpl: answer(200, { status: "errored", error: { message: "Page build failed." } }) });
    expect(errored.state).toBe("unhealthy");
    expect(errored.detail).toContain("Page build failed.");
  });
});
