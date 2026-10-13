import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { churnRows, node, type Row } from "../../helpers/classicalHarness";
import { inProcessWorkerFactory } from "../../../lib/ml/tune/classicalWorker";
import { bestPatch, checkClassicalTune, runClassicalTune, type ClassicalTuneJob } from "../../../lib/ml/tune/run";

const data = churnRows(240);
const dataset = { name: "churn", headers: Object.keys(data[0]), records: data as Row[] };

const job = (over: Partial<ClassicalTuneJob> = {}): ClassicalTuneJob => ({
  projectId: "proj-1",
  nodes: [node("knn", { k: 5 })],
  target: "Churn",
  dataset,
  method: "random",
  metric: "roc_auc",
  maxTrials: 6,
  plan: { kind: "validation" },
  seed: 5,
  concurrency: 2,
  workerFactory: inProcessWorkerFactory,
  ...over,
});

describe("checking the graph", () => {
  it("finds the one classical node and its space", () => {
    const checked = checkClassicalTune([node("knn"), node("output")]);
    expect(checked.ok).toBe(true);
    if (checked.ok) expect(checked.space.params.map((p) => p.name)).toEqual(["k", "metric", "weighting"]);
  });

  it("says why a graph cannot be tuned", () => {
    expect(checkClassicalTune([node("dense")])).toMatchObject({ ok: false, message: expect.stringMatching(/no classical/) });
    expect(checkClassicalTune([node("knn"), { ...node("svm"), id: "s" }])).toMatchObject({ ok: false, message: expect.stringMatching(/2 classical/) });
    expect(checkClassicalTune([node("kmeans")])).toMatchObject({ ok: false, message: expect.stringMatching(/no target/) });
    expect(checkClassicalTune([node("naive_bayes", { variant: "gaussian" })])).toMatchObject({ ok: false, message: expect.stringMatching(/no setting/) });
  });
});

describe("running a search", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("scores the current settings as the number to beat, then searches, and reports the best", async () => {
    const updates: number[] = [];
    const study = await runClassicalTune(job({ keep: false, onUpdate: (s) => updates.push(s.trials.length) }));
    expect(study.status).toBe("done");
    expect(study.trials).toHaveLength(6);
    expect(study.baseline?.value).toBeGreaterThan(0.5);
    expect(study.baseline?.params).toEqual({ k: 5 });
    expect(study.best?.value).toBe(Math.max(...study.trials.map((t) => t.value as number)));
    expect(study.metric).toBe("roc_auc");
    expect(study.direction).toBe("maximize");
    expect(study.validation).toMatch(/validation rows/);
    expect(study.message).toMatch(/Ran all 6 trials/);
    expect(updates[updates.length - 1]).toBe(6);
    expect(bestPatch(study)).toEqual(study.best!.params);
  }, 60_000);

  it("is repeatable: the same seed finds the same trials with the same scores", async () => {
    const a = await runClassicalTune(job({ keep: false }));
    const b = await runClassicalTune(job({ keep: false }));
    expect(b.trials.map((t) => [t.params, t.value])).toEqual(a.trials.map((t) => [t.params, t.value]));
    expect(b.baseline).toEqual(a.baseline);
  }, 60_000);

  it("keeps the study in the project as it goes, and continues a stopped one", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../../lib/project-store");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const record = await import("../../../lib/ml/tune/record");
    const run = await import("../../../lib/ml/tune/run");
    const sandbox = await import("../../../lib/ml/tune/classicalWorker");

    const base = { ...job(), workerFactory: sandbox.inProcessWorkerFactory };
    const controller = new AbortController();
    let seen = 0;
    const first = await run.runClassicalTune({ ...base, maxTrials: 12, signal: controller.signal, onUpdate: (s) => { seen = s.trials.length; if (seen >= 4) controller.abort(); } });
    expect(first.status).toBe("stopped");
    expect(first.stopped).toBe("cancelled");
    expect(first.trials.length).toBeGreaterThanOrEqual(4);
    expect(first.trials.length).toBeLessThan(12);

    const saved = record.listStudies("proj-1");
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe(first.id);
    expect(saved[0].trials).toHaveLength(first.trials.length);
    expect(projectStore.getAssetsByType("tuningStudy", "proj-1")[0].status).toBe("ready");

    const resumed = await run.runClassicalTune({ ...base, maxTrials: 10, resume: saved[0] });
    expect(resumed.id).toBe(first.id);
    expect(resumed.status).toBe("done");
    expect(resumed.trials).toHaveLength(10);
    expect(resumed.trials.slice(0, first.trials.length).map((t) => [t.number, t.value])).toEqual(first.trials.map((t) => [t.number, t.value]));
    expect(record.listStudies("proj-1")).toHaveLength(1);

    // The same search made straight through has the same settings in every trial.
    const straight = await run.runClassicalTune({ ...base, keep: false, maxTrials: 10 });
    expect(resumed.trials.map((t) => t.params)).toEqual(straight.trials.map((t) => t.params));
  }, 120_000);

  it("settles a study that was left running", async () => {
    const { settle } = await import("../../../lib/ml/tune/record");
    const study = await runClassicalTune(job({ keep: false, maxTrials: 3 }));
    const settled = settle({ ...study, status: "running", stopped: undefined });
    expect(settled.status).toBe("stopped");
    expect(settled.message).toMatch(/Continue it/);
    expect(settle(study)).toBe(study);
  }, 60_000);

  it("fails with a message, not a hang, when there is nothing to score on", async () => {
    const noVal = data.map((r) => ({ ...r, split: "test" })) as Row[];
    await expect(runClassicalTune(job({ keep: false, dataset: { name: "x", headers: dataset.headers, records: noVal } }))).rejects.toThrow(/no train rows/);
  });
});
