// A LoRA run seen through to the end, against the project: the record that is made when it starts and kept while it goes, how it is closed
// (done, stopped, failed, lost contact), and the adapter that comes back as an export bundle the storage manager counts. The kernel is a real
// Python process and the script a stand-in (see kernel.test.ts); the project, its blob store and the manager are real.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { localKernel, type LocalKernel } from "../../helpers/pythonKernel";
import { RemoteKernelSession } from "../../../lib/ml/tune/remoteKernelSession";
import { KernelApi, newRunId } from "../../../lib/fineTune/kernel/api";
import { KernelJob } from "../../../lib/fineTune/kernel/job";
import { RUNNER_PY } from "../../../lib/fineTune/kernel/snippets";

const RUN_OK = `
import json, os, time
def note(kind, **fields):
    with open("metrics.jsonl", "a") as handle:
        handle.write(json.dumps({"kind": kind, "t": time.time(), **fields}) + "\\n")
note("stage", stage="loading", message="Loading")
note("rows", train=54, val=6, classNames=["bad", "good"])
note("baseline", accuracy=0.5, loss=0.69, confusion=[[3, 0], [3, 0]])
note("stage", stage="training", message="Training", maxSteps=4, totalEpochs=2)
for epoch in (1, 2):
    time.sleep(0.2)
    note("step", step=epoch * 2, maxSteps=4, epoch=epoch, loss=0.8 / epoch)
    note("epoch", epoch=epoch, totalEpochs=2, loss=0.8 / epoch, valLoss=0.6 / epoch, valAccuracy=0.5 + 0.2 * epoch, valMacroF1=0.5)
os.makedirs("output", exist_ok=True)
open("output/adapter_model.safetensors", "wb").write(bytes(range(256)) * 2000)
open("output/adapter_config.json", "w").write(json.dumps({"r": 8}))
open("output/README.md", "w").write("# adapter")
note("result", bestEpoch=2, loss=0.3, accuracy=0.7, macroF1=0.6, confusion=[[3, 0], [1, 2]], stopped=False)
note("saved", files=[{"name": "README.md", "size": 9}, {"name": "adapter_config.json", "size": 9}, {"name": "adapter_model.safetensors", "size": 512000}])
note("done")
`;

const RUN_FAILS = `
import json, sys, time
with open("metrics.jsonl", "a") as handle:
    handle.write(json.dumps({"kind": "stage", "stage": "loading", "message": "Loading"}) + "\\n")
    handle.write(json.dumps({"kind": "error", "message": "CUDA out of memory", "detail": "Traceback…"}) + "\\n")
sys.exit(1)
`;

let lastEnv: { projectStore: { flushPendingProjectWrites(): Promise<void>; setActiveProjectId(id: string | null): void } } | null = null;

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  projectStore.setActiveProjectId("proj-1");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const drive = await import("../../../lib/fineTune/kernel/drive");
  const records = await import("../../../lib/fineTune/kernel/records");
  const exportBundles = await import("../../../lib/ml/exportBundles");
  const runView = await import("../../../components/studio/finetune/runView");
  const storage = await import("../../../lib/storage");
  const kernelCapsule = await import("../../../lib/repro/capsule/kernelRun");
  const capsuleRead = await import("../../../lib/repro/capsule/read");
  const methods = await import("../../../lib/repro/methods");
  const env = { projectStore, opfs, drive, records, exportBundles, runView, storage, kernelCapsule, capsuleRead, methods };
  lastEnv = env;
  return env;
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

describe("a LoRA run on a kernel, kept in the project", () => {
  let kernel: LocalKernel;
  let session: RemoteKernelSession;
  let api: KernelApi;
  let work: string;
  const started: string[] = [];
  const runner = RUNNER_PY.replace(/^NEEDED = .*$/m, "NEEDED = []");

  beforeAll(async () => {
    kernel = localKernel();
    session = new RemoteKernelSession(kernel);
    work = mkdtempSync(join(tmpdir(), "dlway-kernel-drive-"));
    await session.run(`import os\nos.chdir(${JSON.stringify(work)})`);
    api = new KernelApi(session, async () => {});
  }, 30_000);

  afterAll(async () => {
    for (const runId of started) await api.stop(`dlway-runs/${runId}`, true).catch(() => {});
    kernel.close();
    await new Promise((resolve) => setTimeout(resolve, 300));
    rmSync(work, { recursive: true, force: true });
  });

  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(async () => {
    await lastEnv?.projectStore.flushPendingProjectWrites();
    lastEnv?.projectStore.setActiveProjectId(null);
    lastEnv = null;
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function begin(env: Env, script: string, extra: { onUpdate?: ConstructorParameters<typeof KernelJob>[0]["onUpdate"] } = {}) {
    const runId = newRunId();
    started.push(runId);
    const job = new KernelJob({ api, runId, pollMs: 100, ...extra });
    const run = env.records.recordKernelRunStart({
      outputName: "reviews-lora", baseModelName: "google/bert_uncased_L-2_H-128_A-2", task: "text-classification", datasetAssetId: null,
      hyperparams: { epochs: 2, batchSize: 8, learningRate: 0.0002, loraR: 8 }, kernel: { label: "Test kernel", provider: "jupyter", runId, folder: job.folder }, startedAt: Date.now(),
    })!;
    await job.start({ script, dataset: "review,sentiment\nfine,good\n", datasetName: "reviews", runner });
    return { job, run, runId };
  }
  const input = (env: Env, job: KernelJob, run: { id: string }, extra: object = {}) => ({ job, projectId: "proj-1", runAssetId: run.id, outputName: "reviews-lora", baseModelName: "google/bert_uncased_L-2_H-128_A-2", recordEveryMs: 0, ...extra });

  it("records the run when it starts, and closes it with the adapter kept as an export bundle", async () => {
    const env = await freshEnv();
    const { job, run } = await begin(env, RUN_OK);
    expect(env.projectStore.getAsset(run.id, "proj-1")).toMatchObject({ status: "running", type: "trainingRun", module: "fineTune", metadata: { engine: "kernel", method: "lora", kernel: { label: "Test kernel" } } });
    // What the run is made of, kept when it is sent.
    const records = [{ review: "fine", sentiment: "good" }, { review: "poor", sentiment: "bad" }];
    env.records.keepCapsuleStart(run.id, await env.kernelCapsule.startKernelCapsule({
      projectId: "proj-1", script: "print('tune')\n", datasetAssetId: null,
      data: { name: "reviews", headers: ["review", "sentiment"], records, textColumn: "review", labelColumn: "sentiment", splitColumn: null },
      settings: { epochs: 2, batchSize: 8, learningRate: 0.0002, loraR: 8, baseModel: "google/bert_uncased_L-2_H-128_A-2", task: "text-classification" },
      look: { python: "3.11.0", platform: "linux", packages: { torch: "2.7.1", transformers: "4.57.0", peft: null }, gpu: "Test GPU", gpuMemoryGB: 8 },
    }), "proj-1");

    const end = await env.drive.driveKernelRun(input(env, job, run));
    expect(end.outcome).toBe("done");
    expect(end.fetchError).toBeNull();

    const record = env.projectStore.getAsset(run.id, "proj-1")!;
    expect(record.status).toBe("ready");
    expect(record.metadata).toMatchObject({ stage: "done", epochsCompleted: 2, bestEpoch: 2, adapterBundleAssetId: end.adapterBundleAssetId, filesOnKernel: true });
    expect(record.metadata.evaluation).toMatchObject({ base: { loss: 0.69, accuracy: 0.5 }, tuned: { loss: 0.3, accuracy: 0.7 }, classNames: ["bad", "good"] });
    expect(record.metadata.rows).toMatchObject({ train: 54, val: 6 });

    // The adapter: a bundle of the three files, whose bytes are the ones the kernel wrote.
    const bundle = env.exportBundles.describeBundle(env.projectStore.getAsset(end.adapterBundleAssetId!, "proj-1")!)!;
    expect(bundle.kind).toBe("loraAdapter");
    expect(bundle.files.map((file) => file.name)).toEqual(["README.md", "adapter_config.json", "adapter_model.safetensors"]);
    const model = bundle.files.find((file) => file.name === "adapter_model.safetensors")!;
    expect(model.size).toBe(512000);
    const stored = await env.exportBundles.readBundleFile("proj-1", model);
    expect(new Uint8Array(await stored!.arrayBuffer()).slice(250, 260)).toEqual(Uint8Array.from([250, 251, 252, 253, 254, 255, 0, 1, 2, 3]));
    expect(bundle.asset.inputs).toContain(run.id);

    // The capsule written from the record: what ran, on what, and the adapter it made.
    const read = (await env.capsuleRead.capsuleOfRun(record, "proj-1"))!;
    expect(read).toMatchObject({ recorded: true, intact: true });
    expect(read.capsule.run).toMatchObject({ kind: "finetune-kernel", status: "completed" });
    expect(read.capsule.data).toMatchObject({ name: "reviews", rows: 2, target: "sentiment", classes: ["bad", "good"], split: { method: "held-out", seed: 42, fraction: 0.1 } });
    expect(read.capsule.environment).toMatchObject({ runtime: "kernel", python: { version: "3.11.0", packages: { torch: "2.7.1", transformers: "4.57.0" }, device: "Test GPU" } });
    expect(read.capsule.results.history).toHaveLength(2);
    expect(read.capsule.artifacts.model?.weightsHash).toBe(`sha256:${model.hash.replace(/^sha256-/, "")}`);
    expect(read.capsule.notRecorded.map((entry) => entry.field)).toContain("training.seed");
    const methodsText = env.methods.methodsOf(read.capsule, null).markdown;
    expect(methodsText).toContain("We fine-tuned google/bert_uncased_L-2_H-128_A-2 with LoRA (rank 8)");
    expect(methodsText).toContain("Hugging Face Trainer");
    expect(methodsText).not.toContain("Adam");

    // What the screen shows of the recorded run, read back from its record.
    const view = env.runView.viewFromAsset(record, (id) => env.projectStore.getAsset(id, "proj-1") ?? null);
    expect(view).toMatchObject({ method: "lora", status: "done", title: "reviews-lora", baseModelName: "google/bert_uncased_L-2_H-128_A-2" });
    expect(view.kernel).toMatchObject({ label: "Test kernel", adapterBundleId: end.adapterBundleAssetId, detached: false });
    expect(view.result?.tuned?.accuracy).toBe(0.7);
    expect(env.runView.headline(view)).toBe("70.0% on validation");

    // The storage manager counts it with the rest, under Fine-Tune.
    const report = await env.storage.scanProjectStorage("proj-1");
    const item = report.items.find((candidate) => candidate.id === `asset:${end.adapterBundleAssetId}`)!;
    expect(item.module).toBe("fineTune");
    expect(item.bytes).toBeGreaterThan(512000);
    await job.cleanup();
  }, 60_000);

  it("closes a run that failed with the reason, and keeps no adapter", async () => {
    const env = await freshEnv();
    const { job, run } = await begin(env, RUN_FAILS);
    const end = await env.drive.driveKernelRun(input(env, job, run));
    expect(end.outcome).toBe("failed");
    expect(end.adapterBundleAssetId).toBeNull();
    const record = env.projectStore.getAsset(run.id, "proj-1")!;
    expect(record.status).toBe("failed");
    expect(record.metadata.error).toBe("CUDA out of memory");
    const view = env.runView.viewFromAsset(record);
    expect(view).toMatchObject({ status: "failed", error: "CUDA out of memory" });
    expect(env.runView.headline(view)).toBe("failed");
    await job.cleanup();
  }, 60_000);

  it("leaves a run that was lost as still running, so it can be picked up again", async () => {
    const env = await freshEnv();
    const { job, run } = await begin(env, `import time\ntime.sleep(60)`);
    // The kernel goes: every look fails.
    const gone = new KernelApi({ run: async () => { throw new Error("The remote kernel disconnected before execution finished."); } }, async () => {});
    const lost = new KernelJob({ api: gone, runId: job.folder.split("/")[1], sleep: async () => {} });
    const end = await env.drive.driveKernelRun({ ...input(env, lost, run) });
    expect(end.outcome).toBe("lost");
    const record = env.projectStore.getAsset(run.id, "proj-1")!;
    expect(record.status).toBe("running");
    expect(record.metadata.stage).toBe("lost");
    const view = env.runView.viewFromAsset(record);
    expect(view.status).toBe("running");
    expect(view.kernel?.detached).toBe(true);
    expect(env.runView.headline(view)).toBe("lost contact");
    await api.stop(job.folder, true);
  }, 60_000);

  it("closes a run the person stopped as stopped, not failed", async () => {
    const env = await freshEnv();
    const { job, run } = await begin(env, `import json, time\nwith open("metrics.jsonl", "a") as h:\n    h.write(json.dumps({"kind": "stage", "stage": "loading", "message": "Loading"}) + "\\n")\ntime.sleep(60)`);
    const driving = env.drive.driveKernelRun(input(env, job, run));
    while (job.view.progress.stage !== "loading") await new Promise((resolve) => setTimeout(resolve, 50));
    await job.requestStop(); // not training yet, so it is ended at once
    const end = await driving;
    expect(end.outcome).toBe("stopped");
    expect(end.adapterBundleAssetId).toBeNull();
    const record = env.projectStore.getAsset(run.id, "proj-1")!;
    expect(record.status).toBe("ready");
    expect(record.metadata.stoppedByUser).toBe(true);
    expect(env.runView.viewFromAsset(record).status).toBe("stopped");
    await job.cleanup();
  }, 60_000);

  it("writes into the project when something changed, and not for every look", async () => {
    const env = await freshEnv();
    const { job, run } = await begin(env, RUN_OK);
    const spy = vi.spyOn(env.records, "recordKernelRunProgress");
    const clock = { t: 0 };
    await env.drive.driveKernelRun({ ...input(env, job, run, { recordEveryMs: 1_000_000, now: () => clock.t }) });
    const running = spy.mock.calls.filter((call) => call[1].outcome === "running").length;
    // One write per stage or epoch that changed (loading, training, saving, two epochs), then the end: far fewer than one per look and step.
    expect(running).toBeLessThanOrEqual(8);
    expect(spy.mock.calls[spy.mock.calls.length - 1][1].outcome).toBe("done");
    await job.cleanup();
  }, 60_000);
});
