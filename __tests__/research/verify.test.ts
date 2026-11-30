// Research Verify (M4): a run is done again from its frozen generation and recorded configuration, and judged. The browser path runs the real runner with the training done in this
// process (a stand-in for the Worker); the Python path runs the real transfer script with a local interpreter in place of the remote kernel.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { fixtureSpec } from "./fixtures";
import { trainEvaluate } from "@/lib/research/execution/browserRuntime.mjs";
import { judgeResearchRuns, predictionAgreement, researchChecks } from "@/lib/repro/verify/research";
import { capsuleOfResearchRun } from "@/lib/repro/capsule/fromResearchRun";
import { projectProgress } from "@/components/studio/research/progress";
import type { GenerationManifest, ResearchRun, ResearchSpec } from "@/lib/research/types";

const execute = promisify(execFile);
const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;
const controls = vi.hoisted(() => ({ lock: "leader", snapshotRoot: "", python: "" }));

vi.mock("@/lib/tabLock", () => ({ acquireProjectLock: () => ({ getState: () => controls.lock, subscribe: () => () => {}, requestTakeover: () => {}, release: () => {} }) }));
vi.mock("@/lib/idb/diskHandles", () => ({ getDiskHandle: async () => null, deleteDiskHandle: async () => {} }));
vi.mock("@/lib/runtime/remoteRuntimeStore", () => ({
  useRemoteRuntimeStore: {
    getState: () => ({
      status: "ready",
      config: {},
      interrupt: async () => {},
      // The remote kernel, played by a local Python: the same script, with the run folder under a temporary directory instead of the home folder.
      execute: (code: string, handlers: { onOutput(text: string): void; onError(text: string): void; onDone(): void }) => {
        void (async () => {
          const script = code.replace(/root=Path\.home\(\)\/"\.dlway-research"\/("[^"]+")\/("[^"]+")/, (_, project, run) => `root=Path(${JSON.stringify(controls.snapshotRoot)})/${project}/${run}`);
          const path = resolve(controls.snapshotRoot, "transfer.py");
          await mkdir(controls.snapshotRoot, { recursive: true });
          await writeFile(path, script);
          try {
            const result = await execute(controls.python, [path], { timeout: 180000, maxBuffer: 32 * 1024 * 1024 });
            handlers.onOutput(result.stdout);
          } catch (error) {
            handlers.onError(String((error as { stderr?: string }).stderr ?? error));
          }
          handlers.onDone();
        })();
      },
    }),
  },
}));

/** What `workers/run.worker.ts` does, in this process. */
class InProcessWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate() {}
  postMessage(data: { document: unknown; rows?: Record<string, unknown>[] }) {
    void (async () => {
      const tf = await import("@tensorflow/tfjs");
      await tf.setBackend("cpu");
      await tf.ready();
      const result = await trainEvaluate(tf, data.document as never, data.rows, (row: unknown) => this.onmessage?.({ data: { type: "observation", row } }));
      this.onmessage?.({ data: { type: "done", result, tfjs: tf.version.tfjs } });
    })().catch((error) => this.onmessage?.({ data: { type: "error", message: error instanceof Error ? error.message : String(error) } }));
  }
}

let projects: typeof import("@/lib/project-store");
let repository: typeof import("@/lib/research/repository");
let verify: typeof import("@/lib/repro/verify/research");

beforeEach(async () => {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  installLocalStorageShim();
  installOpfsShim();
  vi.stubGlobal("Worker", InProcessWorker);
  projects = await import("@/lib/project-store");
  repository = await import("@/lib/research/repository");
  verify = await import("@/lib/repro/verify/research");
  await projects.initProjectStore();
  projects.ensureProject("project", "Research verify");
  projects.setActiveProjectId("project");
  await projects.flushPendingProjectWrites();
});
afterEach(async () => {
  await projects.flushPendingProjectWrites();
  projects.setActiveProjectId(null);
  vi.unstubAllGlobals();
  uninstallOpfsShim();
  uninstallLocalStorageShim();
});

async function setup(target: "tfjs" | "pytorch", edit?: (spec: ResearchSpec) => void) {
  const { importSpec } = await import("@/lib/research/portability/spec");
  const wanted = fixtureSpec("mlp", target);
  edit?.(wanted);
  const imported = await importSpec("project", wanted);
  const { compileProject } = await import("@/lib/research/generation/compile");
  const { publishGeneration } = await import("@/lib/research/generation/publish");
  const generation = await publishGeneration(await compileProject(imported.spec, "experiment", target), imported.spec);
  return { ...imported, generation };
}

describe("Research Verify in the browser", () => {
  it("runs the frozen generation again, after the project's files have changed, and calls the same run Identical", async () => {
    const { runBrowser } = await import("@/lib/research/execution/browser");
    const { spec, generation } = await setup("tfjs");
    const original = await runBrowser(generation, spec, "smoke", new AbortController().signal, () => {});
    expect(original.environment).toMatchObject({ backend: "cpu" });
    expect(original.environment.tfjs).toBeTruthy();

    // The editor now holds something else; the repeat reads what was frozen.
    const { getWorkspace } = await import("@/lib/workspace-store");
    const workspace = getWorkspace();
    workspace.files["src/runtime.mjs"] = "throw new Error('edited after the run')";

    const plan = (await verify.prepareResearchVerification("project", original.id))!;
    expect(plan.canRun).toBe(true);
    expect(plan.checks.every((check) => check.state === "ok")).toBe(true);
    expect(plan.expected.name).toBe("exact");

    const rows: unknown[] = [];
    const { run: repeated, record } = await verify.verifyResearchRun(plan, new AbortController().signal, { row: (row) => rows.push(row), text: () => {} });
    expect(rows.length).toBeGreaterThan(0);
    expect(repeated.environment.verifyOf).toBe(original.id);
    expect(record!.verdict).toBe("identical");
    expect(record!.tolerance.name).toBe("exact");
    expect(await repository.listVerifications("project", original.id)).toHaveLength(1);
    // The original is as it was, and the repeat is a run of its own that counts for nothing on the ladder.
    const runs = await repository.listRuns("project");
    expect(runs.find((run) => run.id === original.id)).toEqual(original);
    const progress = projectProgress(spec, generation, runs, {}, { [original.id]: [record!] });
    expect(progress.smoke).toBe(true);
    expect(progress.fullRuns).toBe(0);
  }, 120000);

  it("refuses a full run whose rows were handed to it and kept nowhere", async () => {
    const { generation, spec } = await setup("tfjs");
    const run = { id: "r", status: "completed", mode: "full", runtime: "TensorFlow.js 4.22 CPU worker", config: { seed: 1 }, codeHash: "x", environment: {} } as unknown as ResearchRun;
    const result = researchChecks({ run, generation, spec, generationCodeHash: "x", projectFiles: {} });
    expect(result.canRun).toBe(false);
    expect(result.checks.find((check) => check.id === "data")!.state).toBe("fail");
  });
});

describe("the checks before a repeat", () => {
  const generation = { status: "committed", files: { "data/bound.csv": "a" } } as unknown as GenerationManifest;
  const spec = {} as ResearchSpec;
  const run = (over: Record<string, unknown>) => ({ id: "r", status: "completed", mode: "full", runtime: "native-pytorch", config: { seed: 3, dataPath: "data/bound.csv", deterministic: false }, codeHash: "same", environment: { device: "cuda" }, ...over }) as unknown as ResearchRun;

  it("notes edited code and non-deterministic algorithms, and sets what to expect from them", () => {
    const edited = researchChecks({ run: run({}), generation, spec, generationCodeHash: "other", projectFiles: {} });
    expect(edited.canRun).toBe(true);
    expect(edited.checks.find((check) => check.id === "code")!.state).toBe("note");
    expect(edited.checks.find((check) => check.id === "seed")!.state).toBe("note");
    expect(edited.expected.name).toBe("similar-only");
    const clean = researchChecks({ run: run({ environment: { device: "cpu" } }), generation, spec, generationCodeHash: "same", projectFiles: {} });
    expect(clean.expected.name).toBe("exact");
  });

  it("says when the generation or the run is not there to repeat", () => {
    expect(researchChecks({ run: run({ status: "failed" }), generation, spec, generationCodeHash: "same", projectFiles: {} }).canRun).toBe(false);
    expect(researchChecks({ run: run({}), generation: null, spec, generationCodeHash: null, projectFiles: {} }).canRun).toBe(false);
  });
});

describe("judging a Python repeat", () => {
  const metric = { name: "accuracy", definition: "a", unit: "fraction", split: "test", averaging: "none", direction: "higher" } as const;
  const base = (over: Partial<ResearchRun> = {}): ResearchRun => ({
    schemaVersion: 1, id: "a", projectId: "project", sessionId: "s", experimentId: "e", generationId: "g", specHash: "1".repeat(64), configHash: "2".repeat(64), codeHash: "3".repeat(64), dataHash: "4".repeat(64),
    config: { seed: 5 }, mode: "full", runtime: "native-pytorch", environment: { python: "3.12", torch: "2.9", numpy: "2.1", device: "cpu" }, status: "completed",
    history: [{ epoch: 1, split: "train", metric: "loss", value: 0.5, unit: "value" }], metrics: [{ metric, value: 0.5 }], classes: ["0", "1"], confusion: [[1, 1], [0, 0]],
    predictions: [{ rowId: "0", actual: 0, predicted: 0, scores: [0.9, 0.1] }, { rowId: "1", actual: 0, predicted: 1, scores: [0.4, 0.6] }],
    artifacts: [{ path: "runs/a/checkpoint.pt", hash: "9".repeat(64), size: 3, kind: "checkpoint", location: "browser", blobHash: null }],
    checks: [{ name: "ok", passed: true, detail: "" }], diagnostic: null, startedAt: 1, finishedAt: 2, ...over,
  });

  it("calls the same numbers Identical although the checkpoint files differ byte for byte", async () => {
    const repeated = base({ id: "b", artifacts: [{ path: "runs/b/checkpoint.pt", hash: "8".repeat(64), size: 3, kind: "checkpoint", location: "browser", blobHash: null }] });
    expect((await capsuleOfResearchRun(base())).artifacts.model).toBeNull();
    const record = await judgeResearchRuns(base(), repeated);
    expect(record.verdict).toBe("identical");
    expect(record.summary).toMatch(/exactly the same numbers/);
  });

  it("is Not reproduced on the CPU when one answer differs, and names a changed library", async () => {
    const other = base({ id: "b", environment: { python: "3.12", torch: "2.8", numpy: "2.1", device: "cpu" }, predictions: [{ rowId: "0", actual: 0, predicted: 1, scores: [0.2, 0.8] }, { rowId: "1", actual: 0, predicted: 1, scores: [0.4, 0.6] }], confusion: [[0, 2], [0, 0]] });
    expect(predictionAgreement(base(), other)).toMatchObject({ rows: 2, agreement: 0.5, exact: false });
    const record = await judgeResearchRuns(base(), other);
    expect(record.verdict).toBe("not-reproduced");
    expect(record.causes.join(" ")).toMatch(/libraries changed/);
  });

  it("reads the browser runner's runtime name as the browser, not Python", async () => {
    const capsule = await capsuleOfResearchRun(base({ runtime: "TensorFlow.js 4.22 CPU worker", environment: { backend: "cpu", tfjs: "4.22.0" } }));
    expect(capsule.environment).toMatchObject({ runtime: "browser", python: null, tfjs: { backend: "cpu", version: "4.22.0" } });
  });

  it("says a repeat that failed could not run", async () => {
    const record = await judgeResearchRuns(base(), base({ id: "b", status: "failed", diagnostic: "out of memory", predictions: [], metrics: [], checks: [] }));
    expect(record.verdict).toBe("could-not-run");
    expect(record.summary).toBe("out of memory");
  });
});

describe("Research Verify under Python", () => {
  it.skipIf(!python)("runs a PyTorch project again through the same transfer script and gets the same numbers", async () => {
    controls.python = python!;
    controls.snapshotRoot = resolve(".research-validation", `verify-${Date.now()}`).replaceAll("\\", "/");
    const { runNative } = await import("@/lib/research/execution/native");
    const { spec, generation } = await setup("pytorch");
    const original = await runNative(generation, spec, "smoke", new AbortController().signal, () => {});
    expect(original.status).toBe("completed");
    expect(original.environment.deterministic).toBeTruthy();
    const plan = (await verify.prepareResearchVerification("project", original.id))!;
    expect(plan.canRun).toBe(true);
    const { run: repeated, record } = await verify.verifyResearchRun(plan, new AbortController().signal, { row: () => {}, text: () => {} });
    expect(repeated.id).not.toBe(original.id);
    expect(repeated.environment.verifyOf).toBe(original.id);
    expect(record!.verdict).toBe("identical");
  }, 300000);
});
