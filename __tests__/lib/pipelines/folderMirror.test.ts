// The project-folder mirror, on the real definition, revision and run stores with an in-memory project folder.
// The promises: what lands in the folder is what the stores hold, scrubbed of trust and project ids; a published
// revision is written once and never rewritten; the folder follows the browser's retention; a failure is recorded
// and shown rather than lost; a browser-only project is left alone; and a pipeline can be brought back as a draft.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { asHandle, FakeDirectory } from "../../helpers/fakeFolder";
import type { NodeRun, PipelineEdge, PipelineNode, PipelineRun } from "../../../lib/pipelines/types";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const mirror = await import("../../../lib/pipelines/portability/folderMirror");
  const folder = await import("../../../lib/pipelines/portability/projectFolder");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  const project = new FakeDirectory();
  folder.setProjectFolderAccessForTests(async () => ({ ok: true, root: asHandle(project) }));
  return { projectStore, revisionStore, runsStore, mirror, folder, project };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const split = (id: string, extra: Record<string, unknown> = {}): PipelineNode => ({
  id,
  operationId: "ml.splitDataset",
  operationVersion: 1,
  config: { projectId: "proj-1", trainFraction: 0.7, valFraction: 0.15, splitMode: "random", randomSeed: 42, ...extra },
  inputs: [],
  outputs: [],
});
const stopNode: PipelineNode = { id: "halt", operationId: "control.stop", operationVersion: 1, config: { projectId: "proj-1", outcome: "succeeded", message: "done" }, inputs: [], outputs: [] };
const codeNode: PipelineNode = {
  id: "code",
  operationId: "code.runScript",
  operationVersion: 1,
  config: { projectId: "proj-1", runtime: "javascript", code: "return rows;", source: { origin: "inline" }, params: {}, timeoutSec: 30, trust: { codeHash: "secret", trustedAt: 1 } },
  inputs: [],
  outputs: [],
};
const edges: PipelineEdge[] = [];

async function saveDraft(env: Env, name: string, nodes: PipelineNode[] = [split("s1")], definitionId?: string) {
  return env.revisionStore.saveDraft({ projectId: "proj-1", definitionId, name, nodes, edges, layout: { [nodes[0].id]: { x: 10, y: 20 } } });
}
async function publish(env: Env, definitionId: string, nodes: PipelineNode[] = [split("s1")]) {
  return env.revisionStore.publishRevision({ projectId: "proj-1", definitionId, name: "p", nodes, edges, requiredCapabilities: ["manualExecution"] });
}

let runCounter = 0;
async function addRun(env: Env, definitionId: string, revisionId: string, status: PipelineRun["status"] = "succeeded", nodeRuns: Partial<NodeRun>[] = [{ nodeId: "s1", status: "succeeded" }]): Promise<string> {
  const id = `run_${++runCounter}`;
  const run: PipelineRun = { id, projectId: "proj-1", definitionId, revisionId, triggerContext: { kind: "manual" }, resolvedInputManifest: {}, parameterValues: { seed: 7 }, runtimeFingerprint: "x", status, createdAt: 1000 + runCounter, updatedAt: 2000 + runCounter, outputRefs: [] };
  await env.runsStore.createRun(run, nodeRuns.map((n) => ({ runId: id, resolvedInputHashes: {}, attempt: 1, outputCommitRefs: [], ...n }) as NodeRun));
  return id;
}

describe("the project-folder mirror", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  describe("what it writes", () => {
    it("writes the definition as the same file Export makes, without trust or the project id", async () => {
      const env = await freshEnv();
      const definition = await saveDraft(env, "Weekly retrain", [split("s1"), codeNode]);
      const outcome = await env.mirror.mirrorEverything("proj-1", { prompt: false });
      expect(outcome).toMatchObject({ ok: true, pipelines: 1 });

      const text = (await env.project.read(`.dlway/pipelines/${definition.id}/definition.json`))!;
      const file = JSON.parse(text);
      expect(file).toMatchObject({ format: "dlway-pipeline", contents: "definition-only", pipeline: { name: "Weekly retrain", showing: "draft" } });
      expect(file.nodes.map((n: { id: string }) => n.id)).toEqual(["s1", "code"]);
      expect(text).not.toContain("secret"); // the trust a person gave the code
      expect(text).not.toContain("proj-1"); // the project it came from
      expect(file.layout).toEqual({ s1: { x: 10, y: 20 } });
    });

    it("writes the same bytes every time nothing changed, so a diff shows only real changes", async () => {
      const env = await freshEnv();
      const definition = await saveDraft(env, "Stable");
      await env.mirror.mirrorEverything("proj-1", { prompt: false });
      const first = await env.project.read(`.dlway/pipelines/${definition.id}/definition.json`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      await env.mirror.mirrorEverything("proj-1", { prompt: false });
      expect(await env.project.read(`.dlway/pipelines/${definition.id}/definition.json`)).toBe(first);
    });

    it("writes each published revision once, and never rewrites it", async () => {
      const env = await freshEnv();
      const definition = await saveDraft(env, "Versioned");
      const first = await publish(env, definition.id, [split("s1")]);
      await env.mirror.mirrorEverything("proj-1", { prompt: false });
      const path = `.dlway/pipelines/${definition.id}/revisions/${first.id}.json`;
      const written = JSON.parse((await env.project.read(path))!);
      expect(written).toMatchObject({ format: "dlway-pipeline-revision", revisionNumber: 1, contentHash: first.contentHash, definitionId: definition.id });
      expect(written.nodes[0].config).not.toHaveProperty("projectId");

      // Someone edits the frozen file; a later mirror leaves it alone.
      await env.project.put(path, "edited by hand");
      const second = await publish(env, definition.id, [split("s1", { randomSeed: 99 })]);
      await env.mirror.mirrorEverything("proj-1", { prompt: false });
      expect(await env.project.read(path)).toBe("edited by hand");
      expect(await env.project.read(`.dlway/pipelines/${definition.id}/revisions/${second.id}.json`)).toContain('"revisionNumber": 2');
    });

    it("writes a finished run's steps and outcome, and an evaluation's metrics when there is one", async () => {
      const env = await freshEnv();
      const definition = await saveDraft(env, "With a run");
      const revision = await publish(env, definition.id);
      const metrics = env.projectStore.upsertAsset({ type: "evaluationRun", name: "iris, test evaluation", status: "ready", module: "modelBuilder", inputs: [], metadata: { metrics: { kind: "classification", accuracy: 0.93 }, partition: "test", taskType: "classification" } }, "proj-1")!;
      const runId = await addRun(env, definition.id, revision.id, "succeeded", [
        { nodeId: "s1", status: "succeeded", startedAt: 1, endedAt: 5, note: "took the then path", outputsByPort: { out: { kind: "Dataset", projectId: "proj-1", assetId: "d1", versionId: "v1", label: "iris · v1" } } },
        { nodeId: "eval", status: "succeeded", outputsByPort: { metrics: { kind: "MetricSet", projectId: "proj-1", assetId: metrics.id } } },
      ]);
      const outcome = await env.mirror.mirrorEverything("proj-1", { prompt: false });
      expect(outcome).toMatchObject({ ok: true, runs: 1 });

      const manifest = JSON.parse((await env.project.read(`.dlway/pipelines/${definition.id}/runs/${runId}/manifest.json`))!);
      expect(manifest).toMatchObject({ format: "dlway-pipeline-run", id: runId, status: "succeeded", parameters: { seed: 7 } });
      expect(manifest.steps.map((s: { nodeId: string }) => s.nodeId)).toEqual(["eval", "s1"]);
      expect(manifest.steps.find((s: { nodeId: string }) => s.nodeId === "s1")).toMatchObject({ note: "took the then path", outputs: { out: { kind: "Dataset", label: "iris · v1" } } });
      const metricsFile = JSON.parse((await env.project.read(`.dlway/pipelines/${definition.id}/runs/${runId}/metrics.json`))!);
      expect(metricsFile.eval).toMatchObject({ name: "iris, test evaluation", partition: "test", metrics: { accuracy: 0.93 } });
    });

    it("writes no metrics file for a run that made none, and skips runs still in progress", async () => {
      const env = await freshEnv();
      const definition = await saveDraft(env, "Plain");
      const revision = await publish(env, definition.id);
      const done = await addRun(env, definition.id, revision.id);
      const active = await addRun(env, definition.id, revision.id, "running");
      await env.mirror.mirrorEverything("proj-1", { prompt: false });
      expect(await env.project.read(`.dlway/pipelines/${definition.id}/runs/${done}/manifest.json`)).not.toBeNull();
      expect(await env.project.read(`.dlway/pipelines/${definition.id}/runs/${done}/metrics.json`)).toBeNull();
      expect(await env.project.read(`.dlway/pipelines/${definition.id}/runs/${active}/manifest.json`)).toBeNull();
    });
  });

  describe("keeping up as things change", () => {
    async function running(env: Env) {
      const stop = env.mirror.startPipelineMirror();
      return stop;
    }

    it("writes a saved draft, a published revision and a finished run, without being asked", async () => {
      const env = await freshEnv();
      const stop = await running(env);
      try {
        const definition = await saveDraft(env, "Live");
        await vi.waitFor(async () => expect(await env.project.read(`.dlway/pipelines/${definition.id}/definition.json`)).not.toBeNull());

        const revision = await publish(env, definition.id);
        await vi.waitFor(async () => expect(await env.project.read(`.dlway/pipelines/${definition.id}/revisions/${revision.id}.json`)).not.toBeNull());

        const runId = await addRun(env, definition.id, revision.id);
        const { emitPipelineEvent } = await import("../../../lib/pipelines/events");
        emitPipelineEvent({ kind: "run", projectId: "proj-1", definitionId: definition.id, runId });
        await vi.waitFor(async () => expect(await env.project.read(`.dlway/pipelines/${definition.id}/runs/${runId}/manifest.json`)).not.toBeNull());
        await vi.waitFor(async () => expect((await env.mirror.getMirrorState("proj-1")).lastWriteAt).toBeDefined());
      } finally {
        stop();
      }
    });

    it("removes a pipeline's folder when the pipeline is deleted", async () => {
      const env = await freshEnv();
      const stop = await running(env);
      try {
        const definition = await saveDraft(env, "Doomed");
        await vi.waitFor(async () => expect(await env.project.read(`.dlway/pipelines/${definition.id}/definition.json`)).not.toBeNull());
        await env.revisionStore.deleteDefinition(definition.id);
        await vi.waitFor(async () => expect(await env.project.listAll()).toEqual([]));
      } finally {
        stop();
      }
    });

    it("forgets the runs the browser no longer keeps, so the folder follows its retention", async () => {
      const env = await freshEnv();
      const definition = await saveDraft(env, "Retained");
      const revision = await publish(env, definition.id);
      const oldRun = await addRun(env, definition.id, revision.id);
      const newRun = await addRun(env, definition.id, revision.id);
      await env.mirror.mirrorEverything("proj-1", { prompt: false });
      expect((await env.project.listAll()).filter((p) => p.endsWith("manifest.json")).length).toBe(2);

      await env.runsStore.deleteRuns([oldRun]);
      await env.mirror.mirrorEverything("proj-1", { prompt: false });
      const manifests = (await env.project.listAll()).filter((p) => p.endsWith("manifest.json"));
      expect(manifests).toEqual([`.dlway/pipelines/${definition.id}/runs/${newRun}/manifest.json`]);
    });

    it("does nothing when mirroring is turned off", async () => {
      const env = await freshEnv();
      await env.mirror.setMirrorEnabled("proj-1", false);
      const stop = await running(env);
      try {
        await saveDraft(env, "Quiet");
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(await env.project.listAll()).toEqual([]);
        expect(await env.mirror.getMirrorState("proj-1")).toMatchObject({ enabled: false });
      } finally {
        stop();
      }
    });

    it("leaves a project without a folder alone. That isn't an error", async () => {
      const env = await freshEnv();
      env.folder.setProjectFolderAccessForTests(async () => ({ ok: false, reason: env.folder.NO_FOLDER_OPEN }));
      const stop = await running(env);
      try {
        await saveDraft(env, "Browser only");
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(await env.mirror.getMirrorState("proj-1")).toEqual({ enabled: true });
      } finally {
        stop();
      }
    });

    it("says so when the folder needs its permission back", async () => {
      const env = await freshEnv();
      env.folder.setProjectFolderAccessForTests(async () => ({ ok: false, reason: env.folder.FOLDER_NEEDS_PERMISSION }));
      const stop = await running(env);
      try {
        await saveDraft(env, "Needs permission");
        await vi.waitFor(async () => expect((await env.mirror.getMirrorState("proj-1")).lastError).toBe(env.folder.FOLDER_NEEDS_PERMISSION));
      } finally {
        stop();
      }
    });

    it("records a write that failed instead of losing it, and clears it once a write works", async () => {
      const env = await freshEnv();
      env.project.failures.set("definition.json", "throw");
      const stop = await running(env);
      try {
        const definition = await saveDraft(env, "Failing");
        await vi.waitFor(async () => expect((await env.mirror.getMirrorState("proj-1")).lastError).toBe("The disk is full."));
        env.project.failures.clear();
        await saveDraft(env, "Failing", [split("s1")], definition.id);
        await vi.waitFor(async () => {
          const state = await env.mirror.getMirrorState("proj-1");
          expect(state.lastError).toBeUndefined();
          expect(state.lastWriteAt).toBeDefined();
        });
      } finally {
        stop();
      }
    });

    it("reports a failed manual save with the reason", async () => {
      const env = await freshEnv();
      await saveDraft(env, "Fails");
      env.project.failures.set("definition.json", "throw");
      expect(await env.mirror.mirrorEverything("proj-1", { prompt: true })).toEqual({ ok: false, reason: "The disk is full." });
      expect((await env.mirror.getMirrorState("proj-1")).lastError).toBe("The disk is full.");
    });
  });

  describe("bringing pipelines back", () => {
    it("lists what the folder has, marks what is already here, and flags what can't be read", async () => {
      const env = await freshEnv();
      const here = await saveDraft(env, "Already here");
      await env.mirror.mirrorEverything("proj-1", { prompt: false });
      await env.project.put(".dlway/pipelines/pipelinedef_gone/definition.json", JSON.stringify({ format: "dlway-pipeline", exportedAt: "2026-09-01T00:00:00.000Z", pipeline: { name: "From the folder" }, nodes: [{}, {}] }));
      await env.project.put(".dlway/pipelines/pipelinedef_broken/definition.json", "{ not json");
      await env.project.put(".dlway/pipelines/pipelinedef_empty/notes.txt", "no definition");

      const scan = await env.mirror.scanFolderPipelines("proj-1", { prompt: false });
      if (!scan.ok) throw new Error(scan.reason);
      const byId = Object.fromEntries(scan.pipelines.map((p) => [p.id, p]));
      expect(byId[here.id]).toMatchObject({ name: "Already here", inLibrary: true, steps: 1 });
      expect(byId.pipelinedef_gone).toMatchObject({ name: "From the folder", inLibrary: false, steps: 2, savedAt: "2026-09-01T00:00:00.000Z" });
      expect(byId.pipelinedef_broken.problem).toContain("can't be read");
      expect(byId.pipelinedef_empty.problem).toContain("no definition.json");
    });

    it("restores a pipeline as a draft under its own id, with the project put back and no trust", async () => {
      const env = await freshEnv();
      const definition = await saveDraft(env, "Come back", [split("s1"), codeNode]);
      await env.mirror.mirrorEverything("proj-1", { prompt: false });
      // The browser forgets it (a cleared profile, say); the folder still has it.
      await env.revisionStore.deleteDefinition(definition.id);
      expect(await env.revisionStore.getDefinition(definition.id)).toBeUndefined();

      const restored = await env.mirror.restoreFolderPipeline("proj-1", definition.id, { prompt: false });
      if (!restored.ok) throw new Error(restored.message);
      expect(restored.report.definition.id).toBe(definition.id);
      expect(restored.report.definition.name).toBe("Come back");
      expect(restored.report.codeSteps).toEqual(["code"]);
      const back = (await env.revisionStore.getDefinition(definition.id))!;
      expect(back.publishedRevisionId).toBeUndefined(); // a draft: nothing is published or run
      expect(back.draft!.nodes.map((n) => n.id)).toEqual(["s1", "code"]);
      expect(back.draft!.nodes[0].config).toMatchObject({ projectId: "proj-1", trainFraction: 0.7 });
      expect((back.draft!.nodes[1].config as { trust?: unknown }).trust).toBeUndefined();
      expect(back.draft!.layout).toEqual({ s1: { x: 10, y: 20 } });
    });

    it("won't restore a pipeline that is already in the project, or one that isn't in the folder", async () => {
      const env = await freshEnv();
      const definition = await saveDraft(env, "Here");
      await env.mirror.mirrorEverything("proj-1", { prompt: false });
      expect(await env.mirror.restoreFolderPipeline("proj-1", definition.id, { prompt: false })).toEqual({ ok: false, message: "This pipeline is already in the project." });
      const missing = await env.mirror.restoreFolderPipeline("proj-1", "pipelinedef_nowhere", { prompt: false });
      expect(missing.ok).toBe(false);
    });

    it("refuses a definition file that isn't safe, exactly as Import does", async () => {
      const env = await freshEnv();
      await env.project.put(".dlway/pipelines/pipelinedef_evil/definition.json", '{"format":"dlway-pipeline","formatVersion":1,"pipeline":{"name":"x","showing":"draft"},"nodes":[{"id":"a","operationId":"ml.splitDataset","operationVersion":1,"config":{"__proto__":{"x":1}}}],"edges":[],"parameters":[],"layout":{},"references":[]}');
      const result = await env.mirror.restoreFolderPipeline("proj-1", "pipelinedef_evil", { prompt: false });
      expect(result.ok).toBe(false);
      expect(await env.revisionStore.getDefinition("pipelinedef_evil")).toBeUndefined();
    });

    it("reports why when there's no folder to read", async () => {
      const env = await freshEnv();
      env.folder.setProjectFolderAccessForTests(async () => ({ ok: false, reason: env.folder.NO_FOLDER_OPEN }));
      expect(await env.mirror.scanFolderPipelines("proj-1", { prompt: false })).toEqual({ ok: false, reason: env.folder.NO_FOLDER_OPEN });
      expect(await env.mirror.restoreFolderPipeline("proj-1", "x", { prompt: false })).toEqual({ ok: false, message: env.folder.NO_FOLDER_OPEN });
    });
  });

  it("also mirrors control-flow pipelines (a step with several ports and no outputs)", async () => {
    const env = await freshEnv();
    const definition = await saveDraft(env, "Control", [split("s1"), stopNode]);
    expect(await env.mirror.mirrorEverything("proj-1", { prompt: false })).toMatchObject({ ok: true });
    expect(JSON.parse((await env.project.read(`.dlway/pipelines/${definition.id}/definition.json`))!).nodes.map((n: { operationId: string }) => n.operationId)).toEqual(["ml.splitDataset", "control.stop"]);
  });
});
