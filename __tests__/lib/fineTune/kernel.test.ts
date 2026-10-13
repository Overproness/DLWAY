// A LoRA run on a kernel. The kernel here is the Tune tests' stand-in: a real Python process that runs the code it is sent in one namespace and
// refuses a second request while one runs. The script it is sent is a small stand-in too (no torch, no Hub): it writes the same lines the
// real one does, so what is under test is DLWAY's side: the reading of those lines, the start as a process of its own, the polling, the stop
// (asked, then ended), the bringing back of an adapter in pieces, and what the job says when the kernel is busy or gone.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localKernel, type LocalKernel } from "../../helpers/pythonKernel";
import { RemoteKernelSession } from "../../../lib/ml/tune/remoteKernelSession";
import { KernelApi, KernelBusy, fromBase64, newRunId, toBase64, type KernelCaller } from "../../../lib/fineTune/kernel/api";
import { KernelJob, LOST_AFTER_FAILURES, STOP_GRACE_MS, AdapterTooLarge } from "../../../lib/fineTune/kernel/job";
import { applyMetricLine, foldMetricLines, initialProgress, parseMetricLines, readMetricLine, resultOf } from "../../../lib/fineTune/kernel/protocol";
import { RUNNER_PY, RUN_FOLDER } from "../../../lib/fineTune/kernel/snippets";

const noSleep = async () => {};
const waitFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("what a run writes, and how it is read", () => {
  const line = (value: Record<string, unknown>) => JSON.stringify(value);

  it("reads the lines it knows and counts the ones it does not, without stopping at them", () => {
    const text = [
      line({ kind: "stage", stage: "training", message: "Training", totalEpochs: 3 }),
      line({ kind: "rows", train: 54, val: 6, classNames: ["bad", "good"] }),
      "{ this is a torn write",
      line({ kind: "from-a-newer-script", x: 1 }),
      line({ kind: "step", step: 10, maxSteps: 30, epoch: 1.2, loss: 0.7 }),
      "",
    ].join("\n");
    const { lines, ignored } = parseMetricLines(text);
    expect(lines.map((l) => l.kind)).toEqual(["stage", "rows", "step"]);
    expect(ignored).toBe(2);
    expect(readMetricLine(line({ kind: "stage", stage: "no-such-stage" }))).toBeNull();
    expect(readMetricLine(line({ kind: "epoch" }))).toBeNull(); // an epoch with no number
  });

  it("folds the lines in order into what the screen shows, and the same lines again give the same state", () => {
    const lines = parseMetricLines(
      [
        line({ kind: "stage", stage: "loading", message: "Loading it" }),
        line({ kind: "rows", train: 54, val: 6, classNames: ["bad", "good"] }),
        line({ kind: "baseline", accuracy: 0.5, loss: 0.69, confusion: [[3, 0], [3, 0]] }),
        line({ kind: "stage", stage: "training", message: "Training", totalEpochs: 2 }),
        line({ kind: "step", step: 5, maxSteps: 14, epoch: 0.7, loss: 0.9 }),
        line({ kind: "epoch", epoch: 1, totalEpochs: 2, loss: 0.8, valLoss: 0.6, valAccuracy: 0.66, valMacroF1: 0.6 }),
        line({ kind: "epoch", epoch: 2, totalEpochs: 2, loss: 0.5, valLoss: 0.4, valAccuracy: 0.83, valMacroF1: 0.8 }),
        line({ kind: "epoch", epoch: 2, totalEpochs: 2, loss: 0.5, valLoss: 0.4, valAccuracy: 0.83, valMacroF1: 0.8 }), // a poll that overlapped repeats it
        line({ kind: "result", bestEpoch: 2, loss: 0.4, accuracy: 0.83, macroF1: 0.8, confusion: [[3, 0], [1, 2]], stopped: false }),
        line({ kind: "saved", files: [{ name: "adapter_model.safetensors", size: 100 }] }),
        line({ kind: "done" }),
      ].join("\n"),
    ).lines;
    const progress = foldMetricLines(lines);
    expect(progress.stage).toBe("done");
    expect(progress.finished).toBe(true);
    expect(progress.rows).toEqual({ train: 54, val: 6 });
    expect(progress.classNames).toEqual(["bad", "good"]);
    expect(progress.epochs).toEqual([
      { epoch: 1, totalEpochs: 2, loss: 0.8, valLoss: 0.6, valAccuracy: 0.66 },
      { epoch: 2, totalEpochs: 2, loss: 0.5, valLoss: 0.4, valAccuracy: 0.83 },
    ]);
    expect(progress.steps).toHaveLength(1);
    expect(foldMetricLines(lines)).toEqual(progress);

    // The result panel's own shape: the most-common-class baseline against the tuned adapter.
    expect(resultOf(progress)).toEqual({ bestEpoch: 2, base: { loss: 0.69, accuracy: 0.5 }, tuned: { loss: 0.4, accuracy: 0.83 }, baseConfusion: [[3, 0], [3, 0]], tunedConfusion: [[3, 0], [1, 2]] });
  });

  it("says a run failed with the reason the script gave", () => {
    const progress = applyMetricLine(initialProgress(), { kind: "error", message: "CUDA out of memory", detail: "Traceback…" });
    expect(progress).toMatchObject({ stage: "failed", finished: true, error: { message: "CUDA out of memory", detail: "Traceback…" } });
    expect(resultOf(progress)).toBeNull();
  });
});

describe("the pieces that go through the kernel", () => {
  it("makes run folders the kernel's own check accepts", () => {
    for (let i = 0; i < 50; i++) expect(RUN_FOLDER.test(`dlway-runs/${newRunId()}`)).toBe(true);
    expect(RUN_FOLDER.test("dlway-runs/../etc")).toBe(false);
    expect(RUN_FOLDER.test("/dlway-runs/ft-abc123")).toBe(false);
  });

  it("round-trips bytes through base64", () => {
    const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 31 + 7) % 256);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });
});

// ── A real Python process as the kernel ─────────────────────────────────────

const STAND_IN_RUN = `
import json, os, sys, time, hashlib
def note(kind, **fields):
    with open("metrics.jsonl", "a") as handle:
        handle.write(json.dumps({"kind": kind, "t": time.time(), **fields}) + "\\n")
print("stand-in script started", flush=True)
note("stage", stage="loading", message="Loading the stand-in")
note("rows", train=54, val=6, classNames=["bad", "good"])
note("baseline", accuracy=0.5, loss=0.69, confusion=[[3, 0], [3, 0]])
note("stage", stage="training", message="Training", maxSteps=6, totalEpochs=2)
for epoch in (1, 2):
    for step in range(3):
        time.sleep(0.15)
        note("step", step=(epoch - 1) * 3 + step + 1, maxSteps=6, epoch=epoch - 1 + (step + 1) / 3, loss=1.0 / (epoch + step))
    note("epoch", epoch=epoch, totalEpochs=2, loss=0.9 / epoch, valLoss=0.7 / epoch, valAccuracy=0.5 + 0.2 * epoch, valMacroF1=0.4 + 0.2 * epoch)
note("stage", stage="saving", message="Saving the adapter")
os.makedirs("output", exist_ok=True)
payload = bytes((i * 7 + 3) % 256 for i in range(1_000_000))  # 1 MB: more than two pieces
with open("output/adapter_model.safetensors", "wb") as handle:
    handle.write(payload)
with open("output/adapter_config.json", "w") as handle:
    handle.write(json.dumps({"r": 8}))
with open("hash.txt", "w") as handle:
    handle.write(hashlib.sha256(payload).hexdigest())
note("result", bestEpoch=2, loss=0.35, accuracy=0.7, macroF1=0.6, confusion=[[3, 0], [1, 2]], stopped=False)
note("saved", files=[{"name": "adapter_config.json", "size": 9}, {"name": "adapter_model.safetensors", "size": 1_000_000}])
note("done")
`;

/** Trains until the STOP file appears (as the real script's callback does), then saves and says so. */
const STAND_IN_STOPPABLE = `
import json, os, time
def note(kind, **fields):
    with open("metrics.jsonl", "a") as handle:
        handle.write(json.dumps({"kind": kind, "t": time.time(), **fields}) + "\\n")
note("stage", stage="training", message="Training", maxSteps=1000, totalEpochs=5)
step = 0
while not os.path.exists("STOP") and step < 400:
    time.sleep(0.1)
    step += 1
    note("step", step=step, maxSteps=1000, epoch=step / 200, loss=1.0 / step)
os.makedirs("output", exist_ok=True)
with open("output/adapter_config.json", "w") as handle:
    handle.write("{}")
note("result", bestEpoch=1, loss=0.5, accuracy=0.6, macroF1=0.5, confusion=[[1, 0], [0, 1]], stopped=os.path.exists("STOP"))
note("saved", files=[{"name": "adapter_config.json", "size": 2}])
note("done")
`;

/** Ignores the STOP file, as a run stuck in a long step would. */
const STAND_IN_DEAF = `
import json, time
with open("metrics.jsonl", "a") as handle:
    handle.write(json.dumps({"kind": "stage", "stage": "training", "message": "Training"}) + "\\n")
time.sleep(120)
`;

const STAND_IN_CRASH = `
import sys
print("the model could not be loaded", flush=True)
sys.exit(3)
`;

describe("a run on a kernel, against a real Python process", () => {
  let kernel: LocalKernel;
  let session: RemoteKernelSession;
  let api: KernelApi;
  let work: string;
  const folders: string[] = [];

  // The real runner, with its list of packages emptied: the stand-in scripts need none, and a test must not install anything.
  const runner = RUNNER_PY.replace(/^NEEDED = .*$/m, "NEEDED = []");

  beforeAll(async () => {
    kernel = localKernel();
    session = new RemoteKernelSession(kernel);
    work = mkdtempSync(join(tmpdir(), "dlway-kernel-"));
    await session.run(`import os\nos.chdir(${JSON.stringify(work)})`);
    api = new KernelApi(session, noSleep);
  }, 30_000);

  afterAll(async () => {
    // Anything still running is ended, so a failed test leaves no process behind.
    for (const runId of folders) await api.stop(`dlway-runs/${runId}`, true).catch(() => {});
    kernel.close();
    await waitFor(300);
    rmSync(work, { recursive: true, force: true });
  });

  const newJob = (extra: Partial<ConstructorParameters<typeof KernelJob>[0]> = {}) => {
    const runId = extra.runId ?? newRunId();
    folders.push(runId);
    return new KernelJob({ api, runId, pollMs: 120, ...extra });
  };
  const files = (script: string) => ({ script, dataset: "review,sentiment\nfine,good\nbad,bad\n", datasetName: "reviews", runner });

  it("checks the kernel without importing anything heavy", async () => {
    const found = await api.preflight();
    expect(found.python).toMatch(/^3\.\d+/);
    expect(found.packages).toHaveProperty("torch");
    expect(found.cwd).toBe(work);
    expect(typeof found.internet === "boolean" || found.internet === null).toBe(true);
  }, 30_000);

  it("starts a run as a process of its own, watches it to the end, and brings the adapter back in pieces", async () => {
    const runId = newRunId();
    const seen: string[] = [];
    const job = newJob({ runId, onUpdate: (view) => seen.push(view.progress.stage) });
    await job.start(files(STAND_IN_RUN));
    expect(await job.watch()).toBe("finished");
    expect(seen).toContain("training");

    // Picked up again from the start of the file, as after a reload: the same lines give the same state.
    const again = newJob({ runId });
    expect(await again.watch()).toBe("finished");
    expect(again.view.progress).toEqual(job.view.progress);
    const { progress, log } = again.view;
    expect(progress.stage).toBe("done");
    expect(progress.epochs.map((e) => e.epoch)).toEqual([1, 2]);
    expect(progress.rows).toEqual({ train: 54, val: 6 });
    expect(progress.steps.length).toBe(6);
    expect(progress.result).toMatchObject({ bestEpoch: 2, accuracy: 0.7 });
    expect(log.join("\n")).toContain("stand-in script started");

    const pieces: number[] = [];
    const adapter = await again.fetchAdapter({ pieceBytes: 300_000, onProgress: (done) => pieces.push(done) });
    expect(adapter.map((file) => file.name)).toEqual(["adapter_config.json", "adapter_model.safetensors"]);
    const model = adapter.find((file) => file.name === "adapter_model.safetensors")!;
    expect(model.bytes.length).toBe(1_000_000);
    expect(pieces.length).toBeGreaterThanOrEqual(5); // 1 MB in 300 KB pieces, and the small file
    // What came back is what was written: the stand-in kept the hash of its own bytes.
    expect(createHash("sha256").update(model.bytes).digest("hex")).toBe(await readRemote(session, `${again.folder}/hash.txt`));
    expect(JSON.parse(new TextDecoder().decode(adapter[0].bytes))).toEqual({ r: 8 });

    expect(await again.cleanup()).toBe(true);
    expect((await api.poll(again.folder, { offset: 0, logOffset: 0 })).missing).toBe(true);
  }, 60_000);

  it("asks a run to stop, and it stops itself after its step and keeps what it has", async () => {
    const job = newJob();
    await job.start(files(STAND_IN_STOPPABLE));
    const controller = new AbortController();
    const watching = job.watch(controller.signal);
    while (job.view.progress.stage !== "training") await waitFor(50);
    await waitFor(300);
    await job.requestStop();
    expect(job.view.stopping).toBe(true);
    expect(await watching).toBe("finished");
    expect(job.view.progress.stage).toBe("done");
    expect(job.view.progress.result?.stopped).toBe(true);
    expect((await job.fetchAdapter()).map((file) => file.name)).toEqual(["adapter_config.json"]);
    await job.cleanup();
  }, 60_000);

  it("ends a run that does not stop when asked, once the grace is over, and says it was ended", async () => {
    let clock = 1_000_000;
    const job = newJob({ now: () => clock });
    await job.start(files(STAND_IN_DEAF));
    const controller = new AbortController();
    const watching = job.watch(controller.signal);
    while (job.view.progress.stage !== "training") await waitFor(50);
    await job.requestStop(); // training: asked kindly first
    await waitFor(400);
    expect(job.view.progress.finished).toBe(false); // it is not listening
    clock += STOP_GRACE_MS + 1000;
    expect(await watching).toBe("finished");
    expect(job.view.progress.stage).toBe("failed");
    expect(job.view.progress.error?.message).toContain("It was ended");
    await job.cleanup();
  }, 60_000);

  it("ends at once a run that is not training yet, since it cannot be asked", async () => {
    const job = newJob();
    await job.start(files(STAND_IN_DEAF.replace('"stage": "training"', '"stage": "loading"')));
    const watching = job.watch();
    while (job.view.progress.stage !== "loading") await waitFor(50);
    await job.requestStop();
    expect(await watching).toBe("finished");
    expect(job.view.progress.error?.message).toContain("It was ended");
    await job.cleanup();
  }, 60_000);

  it("says why a run that ended without finishing did, with what it printed", async () => {
    const job = newJob();
    await job.start(files(STAND_IN_CRASH));
    expect(await job.watch()).toBe("finished");
    expect(job.view.progress.stage).toBe("failed");
    expect(job.view.progress.error?.message).toContain("exit code 3");
    expect(job.view.progress.error?.message).toContain("the model could not be loaded");
    await job.cleanup();
  }, 60_000);

  it("says what to do when what the kernel lacks cannot be installed", async () => {
    const job = newJob();
    const needsAPackageThatDoesNotExist = RUNNER_PY.replace(/^NEEDED = .*$/m, 'NEEDED = [("dlway_no_such_module_xyz", "dlway-no-such-package-xyz==99.99.99")]');
    await job.start({ script: STAND_IN_CRASH, dataset: "a\n1\n", datasetName: "x", runner: needsAPackageThatDoesNotExist });
    expect(await job.watch()).toBe("finished");
    expect(job.view.progress.stage).toBe("failed");
    expect(job.view.progress.error?.message).toContain("Could not install dlway-no-such-package-xyz");
    expect(job.view.progress.error?.message).toContain("turn Internet on");
    await job.cleanup();
  }, 120_000);

  it("says a run is not on this kernel when its folder is not there", async () => {
    const job = new KernelJob({ api, runId: "ft-unknown-0000", pollMs: 50 });
    expect(await job.watch()).toBe("missing");
    expect(job.view.progress.error?.message).toContain("not on the kernel");
  });

  it("refuses a path that is not a DLWAY run folder", async () => {
    await expect(api.list("dlway-runs/../..")).rejects.toThrow(/Not a DLWAY run folder/);
    await expect(api.poll("somewhere/else", { offset: 0, logOffset: 0 })).rejects.toThrow(/Not a DLWAY run folder/);
  });
});

async function readRemote(session: RemoteKernelSession, path: string): Promise<string> {
  const answer = await session.run(`_out = open(${JSON.stringify(path)}).read().strip()`, { captureVar: "_out" });
  return String(answer);
}

describe("a kernel that is busy, or gone", () => {
  /** Answers like a kernel: a poll's answer is whatever the script gives; every call is counted. */
  const caller = (handle: (call: number) => Promise<unknown>): KernelCaller & { calls: number } => {
    const object = { calls: 0, run: async () => handle(object.calls++) };
    return object;
  };

  it("skips a look that finds the kernel busy and does not count it against the run", async () => {
    const answers = caller(async (call) => {
      if (call < 3) throw new Error("The remote Python kernel is busy with another run. Wait for it to finish or stop it first.");
      return { missing: false, metrics: '{"kind":"done"}\n', offset: 16, metricsSize: 16, log: "", logOffset: 0, alive: false, exit: { code: 0 } };
    });
    const views: string[] = [];
    const job = new KernelJob({ api: new KernelApi(answers, noSleep), runId: "ft-busy-0001", sleep: noSleep, onUpdate: (view) => views.push(view.contact) });
    expect(await job.watch()).toBe("finished");
    expect(views).toContain("busy");
    expect(job.view.contact).toBe("ok");
    expect(job.view.progress.stage).toBe("done");
  });

  it("is patient when it starts a run: the kernel being busy for a moment does not fail the start", async () => {
    let busyFor = 4;
    const patient = caller(async () => {
      if (busyFor-- > 0) throw new Error("The remote Python kernel is busy with another run.");
      return { size: 1 };
    });
    const api = new KernelApi(patient, noSleep);
    await expect(api.uploadFile("dlway-runs/ft-patient-1", "x.txt", "hello")).resolves.toBeUndefined();
    expect(patient.calls).toBe(5);
    await expect(new KernelApi(caller(async () => { throw new Error("busy with another run"); }), noSleep).poll("dlway-runs/ft-patient-1", { offset: 0, logOffset: 0 })).rejects.toBeInstanceOf(KernelBusy);
  });

  it("says it lost the kernel after enough looks that did not work, and does not call the run failed", async () => {
    const gone = caller(async () => {
      throw new Error("The remote kernel disconnected before execution finished.");
    });
    const job = new KernelJob({ api: new KernelApi(gone, noSleep), runId: "ft-gone-00001", sleep: noSleep });
    expect(await job.watch()).toBe("lost");
    expect(gone.calls).toBe(LOST_AFTER_FAILURES);
    expect(job.view.contact).toBe("lost");
    expect(job.view.progress.finished).toBe(false); // the run may be going on
    expect(job.view.log.join(" ")).toContain("disconnected");
  });

  it("stops looking when told to", async () => {
    const forever = caller(async () => ({ missing: false, metrics: "", offset: 0, metricsSize: 0, log: "", logOffset: 0, alive: true, exit: null }));
    const controller = new AbortController();
    const job = new KernelJob({ api: new KernelApi(forever, noSleep), runId: "ft-forever-01", sleep: async () => controller.abort() });
    expect(await job.watch(controller.signal)).toBe("detached");
  });

  it("asks again for a piece of the adapter whose answer was lost, and gives up with a reason after a few tries", async () => {
    const piece = { size: 3, b64: toBase64(Uint8Array.from([1, 2, 3])) };
    let lost = 2;
    const flaky = caller(async () => (lost-- > 0 ? undefined : piece)); // the marker never came: the run's answer is undefined
    const read = await new KernelApi(flaky, noSleep).readPiece("dlway-runs/ft-flaky-0001", "adapter_model.safetensors", 0, 3);
    expect(Array.from(read.bytes)).toEqual([1, 2, 3]);
    expect(flaky.calls).toBe(3);

    const unreadable = caller(async () => { throw new Error("The kernel's answer could not be read."); });
    await expect(new KernelApi(unreadable, noSleep).readPiece("dlway-runs/ft-flaky-0001", "adapter_config.json", 40, 3)).rejects.toThrow(/could not be read.*adapter_config\.json, from byte 40/);
    expect(unreadable.calls).toBe(4);

    // Any other failure (the kernel is gone) is not retried here: the caller says what happened.
    const gone = caller(async () => { throw new Error("The remote kernel disconnected before execution finished."); });
    await expect(new KernelApi(gone, noSleep).readPiece("dlway-runs/ft-flaky-0001", "x", 0, 1)).rejects.toThrow(/disconnected/);
    expect(gone.calls).toBe(1);
  });

  it("leaves an adapter that is too large on the kernel, and says where", async () => {
    const big = caller(async () => ({ files: [{ name: "adapter_model.safetensors", size: 400 * 1024 * 1024 }] }));
    const job = new KernelJob({ api: new KernelApi(big, noSleep), runId: "ft-big-000001", sleep: noSleep });
    await expect(job.fetchAdapter()).rejects.toBeInstanceOf(AdapterTooLarge);
    await expect(job.fetchAdapter()).rejects.toThrow(/dlway-runs\/ft-big-000001\/output/);
  });
});
