// Verify's logic (M4, Phase 2): what a run needs before it can be repeated, how close a repeat has to be, how two capsules are compared, and what the verdict says and why. Pure; the run
// that is verified for real, through the project store, is verifyRun.test.ts.

import { describe, expect, it } from "vitest";
import { compareCapsules } from "../../lib/repro/verify/compare";
import { checkPreconditions } from "../../lib/repro/verify/preconditions";
import { TOLERANCES, diffEnvironment, selectTolerance } from "../../lib/repro/verify/tolerance";
import { couldNotRun, judge } from "../../lib/repro/verify/verdict";
import type { Capsule } from "../../lib/repro/capsule/schema";

const sha = (c: string) => `sha256:${c.repeat(64)}`;

function capsule(overrides: Partial<{ backend: string; gpu: string | null; tfjs: string; weights: string | null; seeded: boolean; version: 0 | 1; dlway: string; metrics: Record<string, number>; history: Capsule["results"]["history"]; dataHash: string | null; code: boolean }> = {}): Capsule {
  const o = { backend: "webgpu", gpu: "NVIDIA GeForce RTX 3050 Laptop GPU", tfjs: "4.22.0", weights: sha("a"), seeded: true, version: 1 as 0 | 1, dlway: "1.54.3", dataHash: sha("d"), code: true, ...overrides };
  return {
    capsuleVersion: o.version,
    run: { id: "run", kind: "builder-tfjs", projectId: "p", startedAt: 0, finishedAt: 1, status: "completed", verifyOf: null },
    design: { modelGraphId: "mg", graphHash: sha("g"), layers: 3, parameters: 50 },
    code: o.code ? { filename: "generated_model.js", blob: sha("c"), hash: sha("c"), generator: "tfCodeGenerator@1" } : null,
    data: { datasetId: "ds", name: "iris", versionId: "dsv", versionNumber: 3, treeId: null, contentHash: o.dataHash, rows: 150, columns: ["a", "label"], features: ["a"], target: "label", classes: ["x", "y"], split: { method: "held-out", seed: 42, fraction: 0.2 } },
    training: { settings: {}, seed: 7, seeded: o.seeded, effective: null, recoveries: null },
    environment: {
      dlway: { version: o.dlway, commit: null, buildTime: null },
      runtime: "browser",
      browser: { brands: "Chrome 154", platform: "Windows", deviceMemoryGB: 8, cores: 8 },
      tfjs: { version: o.tfjs, backend: o.backend, flags: {} },
      gpu: o.gpu ? { vendor: "nvidia", architecture: "ampere", description: o.gpu, kind: "dedicated" } : null,
      python: null,
    },
    project: { git: null },
    results: {
      history: o.history ?? [{ epoch: 1, loss: 0.9, accuracy: 0.6, valLoss: 0.95, valAccuracy: 0.55 }, { epoch: 2, loss: 0.5, accuracy: 0.8, valLoss: 0.6, valAccuracy: 0.75 }],
      metrics: o.metrics ?? { loss: 0.5, accuracy: 0.8, valLoss: 0.6, valAccuracy: 0.75 },
      predictions: null,
    },
    artifacts: { model: { assetId: "m", path: "browser:m", weightsHash: o.weights } },
    notRecorded: [],
    hash: sha("0"),
  };
}

describe("which tolerance applies", () => {
  const facts = { capsuleVersion: 1 as const, seeded: true, sameCode: true };
  it("is exact on the same CPU or WASM backend with the same TensorFlow.js", () => {
    expect(selectTolerance(capsule({ backend: "cpu" }).environment, capsule({ backend: "cpu" }).environment, facts).name).toBe("exact");
    expect(selectTolerance(capsule({ backend: "wasm", gpu: null }).environment, capsule({ backend: "wasm", gpu: null }).environment, facts).name).toBe("exact");
  });
  it("is tight on the same GPU, wider on another, wider again on another backend", () => {
    expect(selectTolerance(capsule().environment, capsule().environment, facts).name).toBe("same-gpu");
    expect(selectTolerance(capsule().environment, capsule({ gpu: "Intel UHD" }).environment, facts).name).toBe("different-gpu");
    expect(selectTolerance(capsule().environment, capsule({ backend: "webgl" }).environment, facts).name).toBe("different-backend");
  });
  it("is wider when TensorFlow.js is not the same, and 'similar only' for a run that cannot be repeated exactly", () => {
    expect(selectTolerance(capsule({ backend: "cpu" }).environment, capsule({ backend: "cpu", tfjs: "4.23.0" }).environment, facts).name).toBe("different-gpu");
    expect(selectTolerance(capsule().environment, capsule().environment, { ...facts, seeded: false }).name).toBe("similar-only");
    expect(selectTolerance(capsule().environment, capsule().environment, { ...facts, capsuleVersion: 0 }).name).toBe("similar-only");
    expect(selectTolerance(capsule().environment, capsule().environment, { ...facts, sameCode: false }).name).toBe("similar-only");
  });
  it("lists what differs between two places, and nothing when they are the same", () => {
    expect(diffEnvironment(capsule().environment, capsule().environment)).toEqual([]);
    const fields = diffEnvironment(capsule().environment, capsule({ backend: "webgl", gpu: "Intel UHD", dlway: "1.55.0" }).environment).map((d) => d.field);
    expect(fields).toEqual(expect.arrayContaining(["backend", "gpu", "dlway"]));
  });
});

describe("comparing two capsules", () => {
  it("calls equal weights equal, and says nothing about weights it was not given", () => {
    expect(compareCapsules(capsule(), capsule(), TOLERANCES["same-gpu"]).weights).toBe("equal");
    expect(compareCapsules(capsule(), capsule({ weights: sha("b") }), TOLERANCES["same-gpu"]).weights).toBe("different");
    expect(compareCapsules(capsule({ weights: null }), capsule(), TOLERANCES["same-gpu"]).weights).toBe("unknown");
  });

  it("holds each metric to the tolerance: an accuracy by its difference, a loss by its share", () => {
    const near = compareCapsules(capsule(), capsule({ weights: sha("b"), metrics: { loss: 0.505, accuracy: 0.805, valLoss: 0.601, valAccuracy: 0.752 } }), TOLERANCES["different-gpu"]);
    expect(near.metrics.every((m) => m.ok)).toBe(true);
    expect(near.withinTolerance).toBe(true);
    const far = compareCapsules(capsule(), capsule({ weights: sha("b"), metrics: { loss: 0.6, accuracy: 0.7, valLoss: 0.6, valAccuracy: 0.75 } }), TOLERANCES["different-gpu"]);
    expect(far.metrics.filter((m) => !m.ok).map((m) => m.name).sort()).toEqual(["accuracy", "loss"]);
    expect(far.withinTolerance).toBe(false);
  });

  it("finds the epoch where two curves part, and notices a run that stopped sooner", () => {
    const history = [{ epoch: 1, loss: 0.9, accuracy: 0.6 }, { epoch: 2, loss: 0.5, accuracy: 0.8 }, { epoch: 3, loss: 0.3, accuracy: 0.9 }];
    const apart = [{ epoch: 1, loss: 0.9, accuracy: 0.6 }, { epoch: 2, loss: 0.6, accuracy: 0.8 }, { epoch: 3, loss: 0.5, accuracy: 0.9 }];
    const compared = compareCapsules(capsule({ history }), capsule({ history: apart }), TOLERANCES["different-gpu"]);
    expect(compared.curves.firstDivergence).toBe(2);
    expect(compared.curves.ok).toBe(false);
    const shorter = compareCapsules(capsule({ history }), capsule({ history: history.slice(0, 2) }), TOLERANCES["different-gpu"]);
    expect(shorter.curves).toMatchObject({ original: 3, repeated: 2, compared: 2, ok: false });
  });

  it("has nothing to say when no metric is shared, which is not 'within tolerance'", () => {
    expect(compareCapsules(capsule({ metrics: {} }), capsule({ metrics: {} }), TOLERANCES["same-gpu"]).withinTolerance).toBe(false);
  });
});

describe("the verdict", () => {
  it("is Identical when the weights are the same, whatever the metrics' rounding", () => {
    const verdict = judge(capsule(), capsule());
    expect(verdict.verdict).toBe("identical");
    expect(verdict.causes).toEqual([]);
  });

  it("is Reproduced when the weights differ but every number is within tolerance, on the same device", () => {
    const verdict = judge(capsule(), capsule({ weights: sha("b"), metrics: { loss: 0.50004, accuracy: 0.8, valLoss: 0.6, valAccuracy: 0.75 }, history: [{ epoch: 1, loss: 0.90003, accuracy: 0.6, valLoss: 0.95, valAccuracy: 0.55 }, { epoch: 2, loss: 0.5, accuracy: 0.8, valLoss: 0.6, valAccuracy: 0.75 }] }));
    expect(verdict.verdict).toBe("reproduced");
    expect(verdict.tolerance.name).toBe("same-gpu");
  });

  it("is Not reproduced outside tolerance, and its causes are the recorded differences between the two places", () => {
    const verdict = judge(capsule(), capsule({ backend: "webgl", gpu: "Intel UHD Graphics", weights: sha("b"), metrics: { loss: 0.9, accuracy: 0.5, valLoss: 0.9, valAccuracy: 0.5 } }));
    expect(verdict.verdict).toBe("not-reproduced");
    expect(verdict.causes).toEqual(expect.arrayContaining(["The backend changed from webgpu to webgl.", "The GPU changed from NVIDIA GeForce RTX 3050 Laptop GPU to Intel UHD Graphics."]));
  });

  it("does not invent a cause: with none recorded it says so", () => {
    const verdict = judge(capsule(), capsule({ weights: sha("b"), metrics: { loss: 0.9, accuracy: 0.5, valLoss: 0.9, valAccuracy: 0.5 } }));
    expect(verdict.verdict).toBe("not-reproduced");
    expect(verdict.causes).toEqual(["No difference between where the two runs ran was recorded that explains it."]);
  });

  it("on the same CPU, other weights from the same seed is called what it is: not repeatable", () => {
    const verdict = judge(capsule({ backend: "cpu", gpu: null }), capsule({ backend: "cpu", gpu: null, weights: sha("b") }));
    expect(verdict.verdict).toBe("not-reproduced");
    expect(verdict.causes[0]).toContain("something in this run is not repeatable");
  });

  it("says when the data is not the data the original read, and refuses to call it Identical", () => {
    const verdict = judge(capsule(), capsule({ dataHash: sha("e") }));
    expect(verdict.verdict).toBe("not-reproduced");
    expect(verdict.causes[0]).toContain("data");
  });

  it("says a run that was not seeded cannot be reproduced exactly, and a run with no capsule only similar", () => {
    const unseeded = judge(capsule({ seeded: false }), capsule({ weights: sha("b"), metrics: { loss: 0.9, accuracy: 0.5, valLoss: 0.9, valAccuracy: 0.5 } }));
    expect(unseeded.causes).toContain("The original run was not seeded, so no later run can give its numbers exactly.");
    expect(unseeded.tolerance.name).toBe("similar-only");
    const old = judge(capsule({ version: 0, code: false, weights: null }), capsule({ weights: sha("b"), metrics: { loss: 0.9, accuracy: 0.5, valLoss: 0.9, valAccuracy: 0.5 } }));
    expect(old.tolerance.name).toBe("similar-only");
    expect(old.causes[0]).toContain("did not record its script");
  });

  it("can say a verification could not run", () => {
    expect(couldNotRun("The data is gone.", TOLERANCES.exact)).toMatchObject({ verdict: "could-not-run", comparison: null, causes: ["The data is gone."] });
  });
});

describe("before a run is repeated", () => {
  const input = (extra: Partial<Parameters<typeof checkPreconditions>[0]> = {}) => ({ capsule: capsule(), code: "// the script", currentData: { contentHash: sha("d") }, designKept: true, ...extra });
  const state = (result: ReturnType<typeof checkPreconditions>, id: string) => result.checks.find((c) => c.id === id)!.state;

  it("can run when the data matches, the script is there and the design is kept", () => {
    const result = checkPreconditions(input());
    expect(result.canRun).toBe(true);
    expect(result.script).toBe("stored");
    expect(result.checks.map((c) => c.state)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(result.expected.name).toBe("same-gpu");
  });

  it("refuses when the data changed or is gone, and offers a way back to it", () => {
    const changed = checkPreconditions(input({ currentData: { contentHash: sha("e") } }));
    expect(changed.canRun).toBe(false);
    expect(state(changed, "data")).toBe("fail");
    expect(changed.checks.find((c) => c.id === "data")!.title).toContain("changed");
    const gone = checkPreconditions(input({ currentData: "unreadable" }));
    expect(gone.canRun).toBe(false);
    expect(gone.checks.find((c) => c.id === "data")!.offers).toContain("Import the capsule's data");
  });

  it("falls back to today's code for a run that kept none (or whose script is gone), labelled, and expects only 'similar'", () => {
    const old = checkPreconditions(input({ capsule: capsule({ version: 0, code: false, dataHash: null }), code: null, currentData: null }));
    expect(old.canRun).toBe(true);
    expect(old.script).toBe("today");
    expect(old.expected.name).toBe("similar-only");
    const gone = checkPreconditions(input({ code: null }));
    expect(gone.script).toBe("today");
    expect(state(gone, "code")).toBe("note");
  });

  it("does not run without the design the run started from", () => {
    const result = checkPreconditions(input({ designKept: false }));
    expect(result.canRun).toBe(false);
    expect(state(result, "design")).toBe("fail");
  });

  it("notes a run that was not seeded, and one whose data cannot be checked", () => {
    expect(state(checkPreconditions(input({ capsule: capsule({ seeded: false }) })), "seed")).toBe("note");
    expect(state(checkPreconditions(input({ currentData: null })), "data")).toBe("note");
  });
});
