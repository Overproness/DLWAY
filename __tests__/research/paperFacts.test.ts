// The paper's numbers (M9): the extraction stage, the merge that never undoes what a person confirmed, the comparison against seeded runs, the parameter count and the experiment card.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { fixtureSpec } from "./fixtures";
import { entryOfExtraction, mergeReported } from "@/lib/research/paper/facts";
import { comparisonRuns, guessAugmentation, guessSplit, paperRows, parameterCount } from "@/lib/research/paper/compare";
import { cardMarkdown, cardPdf, experimentCard } from "@/lib/research/paper/card";
import { readPdfText } from "@/lib/export/pdf";
import { seedConfigs } from "@/lib/research/execution/seeds";
import { compileProject } from "@/lib/research/generation/compile";
import { applyParameter } from "@/lib/research/config/resolve";
import { stagePrompt } from "@/lib/research/extraction/prompts/stages";
import { alignReportedEvidence, validateReportedEvidence } from "@/lib/research/extraction/evidence";
import type { ExtractionRecord, PaperFacts, ReportedExtraction, ResearchRun, ResearchSession, ResearchSpec } from "@/lib/research/types";

const controls = vi.hoisted(() => ({ lock: "leader" }));
vi.mock("@/lib/tabLock", () => ({ acquireProjectLock: () => ({ getState: () => controls.lock, subscribe: () => () => {}, requestTakeover: () => {}, release: () => {} }) }));
vi.mock("@/lib/idb/diskHandles", () => ({ getDiskHandle: async () => null, deleteDiskHandle: async () => {} }));

const h = (c: string) => c.repeat(64);

const extracted = (over: Partial<ReportedExtraction["results"][number]> = {}): ReportedExtraction["results"][number] => ({
  experimentId: "experiment", metric: "error", split: "test", unit: "percent", averaging: "none", value: 8.75, aggregate: "mean", runs: 3, spreadKind: "std", spreadValue: 0.2, variant: "", conditions: "single crop",
  evidence: [{ documentId: "paper", documentHash: h("1"), page: 1, blockId: "b", start: 0, end: 4, quote: "8.75", method: "text" }],
  ...over,
});

const session = { assignments: [{ documentId: "paper", role: "primary", included: true, parentId: null }, { documentId: "other", role: "reference", included: true, parentId: null }] } as unknown as ResearchSession;

const record = (documentId: string, results: ReportedExtraction["results"]): ExtractionRecord => ({ id: documentId, projectId: "project", sessionId: "s", documentId, stage: "results", fingerprint: h("9"), data: { title: "", authors: [], experiments: [], facts: [], figures: [], diagnostics: [] }, reported: results, provider: "p", model: "m", createdAt: 1 });

describe("reading what the paper reports", () => {
  it("has its own prompt and checks each quote against the page", () => {
    expect(stagePrompt("results")).toMatch(/current stage: results/);
    const chunks = [{ documentId: "paper", documentHash: h("1"), page: 1, blockId: "b", start: 0, text: "8.75", method: "text" as const }];
    const wrong = { results: [extracted({ evidence: [{ ...extracted().evidence[0], start: 9, end: 13 }] })], diagnostics: [] };
    const aligned = alignReportedEvidence(wrong, chunks);
    expect(aligned.results[0].evidence[0]).toMatchObject({ start: 0, end: 4 });
    expect(() => validateReportedEvidence(aligned, chunks)).not.toThrow();
    expect(() => validateReportedEvidence({ results: [extracted({ evidence: [{ ...extracted().evidence[0], quote: "9.99" }] })], diagnostics: [] }, chunks)).toThrow();
  });

  it("keeps what a person decided, drops what is no longer read, and ignores a reference paper", () => {
    const spec = fixtureSpec();
    const first = mergeReported({ schemaVersion: 1, reported: [], protocols: [] }, session, spec, [record("paper", [extracted()]), record("other", [extracted({ value: 3 })])]);
    expect(first.reported).toHaveLength(1);
    expect(first.reported[0]).toMatchObject({ status: "needs-review", origin: "paper", spread: { kind: "std", value: 0.2 } });
    const confirmed: PaperFacts = { ...first, reported: [{ ...first.reported[0], status: "confirmed" }, { ...entryOfExtraction(extracted({ value: 7 })), status: "needs-review" }] };
    const again = mergeReported(confirmed, session, spec, [record("paper", [extracted(), extracted({ value: 6.5 })])]);
    expect(again.reported.map((entry) => [entry.value, entry.status])).toEqual([[8.75, "confirmed"], [6.5, "needs-review"]]);
  });
});

describe("what the paper's words say", () => {
  it("reads a split and augmentation only where the words say it", () => {
    expect(guessSplit("We use the official test set of 10,000 images.")).toBe("official");
    expect(guessSplit("a random 80/20 split")).toBe("random");
    expect(guessSplit("10-fold cross validation")).toBe("kfold");
    expect(guessSplit("Standard data.")).toBeNull();
    expect(guessAugmentation("no data augmentation was used")).toEqual([]);
    expect(guessAugmentation("random horizontal flips and 4-pixel padding then random crops")).toEqual(["flip", "pad_crop"]);
    expect(guessAugmentation("mixup")).toEqual(["other:mixup"]);
    expect(guessAugmentation("Inputs are standardised.")).toBeNull();
  });
});

async function prepared() {
  const spec: ResearchSpec = fixtureSpec("mlp", "tfjs");
  let experiment = spec.experiments[0];
  for (const [path, value] of Object.entries({ epochs: 4, normalization: "standard" })) experiment = applyParameter(experiment, path, value as never);
  experiment = { ...experiment, dataset: { name: "Iris", version: "", protocol: "the official test set", preprocessing: "standardised inputs, no augmentation" } };
  spec.experiments = [experiment];
  const generation = await compileProject(spec, "experiment", "tfjs");
  return { spec, generation, experiment };
}

const metric = (name: string) => ({ name, definition: name, unit: "fraction" as const, split: "test" as const, averaging: "none" as const, direction: "higher" as const });
function run(spec: ResearchSpec, id: string, accuracy: number, over: Partial<ResearchRun> = {}): ResearchRun {
  return {
    schemaVersion: 1, id, projectId: "project", sessionId: "s", experimentId: "experiment", generationId: "g", specHash: spec.hash, configHash: h("2"), codeHash: h("3"), dataHash: h("4"),
    config: { epochs: 4, normalization: "standard", splitColumn: "split", seed: 1 }, mode: "full", runtime: "TensorFlow.js 4.22 CPU worker", environment: { backend: "cpu" }, status: "completed",
    history: [1, 2, 3, 4].map((epoch) => ({ epoch, split: "train" as const, metric: "loss", value: 0.5, unit: "value" as const })),
    metrics: [{ metric: metric("accuracy"), value: accuracy }], classes: [], confusion: [], predictions: [], artifacts: [], checks: [], diagnostic: null, startedAt: 10, finishedAt: 20, ...over,
  };
}

describe("the paper against our runs", () => {
  const facts: PaperFacts = {
    schemaVersion: 1,
    reported: [{ ...entryOfExtraction(extracted()), status: "confirmed" }],
    protocols: [{ experimentId: "experiment", split: null, augmentation: null, evaluation: null, parameters: null, variant: null, boundDataset: "Iris", boundSplitOfficial: true }],
  };

  it("compares the seeds of the newest group when the protocol matches, and converts the paper's error to accuracy", async () => {
    const { spec, generation } = await prepared();
    const runs = [
      run(spec, "a", 0.91, { environment: { backend: "cpu", group: "g1" }, startedAt: 30 }),
      run(spec, "b", 0.912, { environment: { backend: "cpu", group: "g1" }, startedAt: 31 }),
      run(spec, "c", 0.914, { environment: { backend: "cpu", group: "g1" }, startedAt: 32 }),
      run(spec, "old", 0.5),
      run(spec, "repeat", 0.2, { environment: { verifyOf: "a" }, startedAt: 40 }),
    ];
    expect(comparisonRuns(spec, runs, "experiment").map((r) => r.id).sort()).toEqual(["a", "b", "c"]);
    const [row] = paperRows(spec, facts, runs, generation, "experiment");
    expect(row.comparison.paper).toMatchObject({ name: "accuracy", value: 0.9125 });
    expect(row.comparison.comparable).toBe(true);
    expect(row.comparison.verdict).toBe("matches");
    expect(row.comparison.ours.n).toBe(3);
  });

  it("gives no difference when the split differs, and says why", async () => {
    const { spec, generation } = await prepared();
    const [row] = paperRows(spec, facts, [run(spec, "a", 0.91, { config: { epochs: 4, normalization: "standard", splitColumn: "", seed: 1 } })], generation, "experiment");
    expect(row.comparison.verdict).toBeNull();
    expect(row.comparison.difference).toBeNull();
    expect(row.comparison.reasons.join(" ")).toMatch(/Split protocol differs/);
  });

  it("does not call the bound data the paper's dataset unless a person says so", async () => {
    const { spec, generation } = await prepared();
    const [row] = paperRows(spec, { ...facts, protocols: [] }, [run(spec, "a", 0.91)], generation, "experiment");
    expect(row.comparison.checklist.find((item) => item.id === "dataset")!.status).toBe("unknown");
    expect(row.comparison.assumed.join(" ")).toMatch(/Dataset/);
  });

  it("counts the generated network's parameters from its compiled shapes", async () => {
    const { generation } = await prepared();
    // dense 4->8 (40), dense 8->3 (27)
    expect(parameterCount(generation)).toBe(4 * 8 + 8 + 8 * 3 + 3);
  });

  it("writes a card that says where every line came from", async () => {
    const { spec, generation, experiment } = await prepared();
    const rows = experimentCard(spec, experiment, facts, "tfjs", generation);
    expect(rows.find((row) => row.label === "Parameters")!.value).toMatch(/67 in the generated project/);
    expect(rows.some((row) => row.section === "Reported results" && row.status === "paper")).toBe(true);
    expect(rows.every((row) => row.status)).toBe(true);
    expect(cardMarkdown(experiment.title, rows)).toMatch(/## Reported results/);
  });

  it("seeds a group from the seed a full run would use", async () => {
    const { generation } = await prepared();
    const configs = seedConfigs(generation, {}, 3);
    const base = configs[0].seed as number;
    expect(configs.map((c) => c.seed)).toEqual([base, base + 1, base + 2]);
  });
});

describe("analysis reads the reported numbers and keeps them beside the specification", () => {
  beforeEach(() => {
    vi.resetModules();
    globalThis.indexedDB = new IDBFactory();
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallOpfsShim();
    uninstallLocalStorageShim();
  });

  it("saves them as needing review, and keeps a confirmation through the next analysis", async () => {
    const projects = await import("@/lib/project-store");
    await projects.initProjectStore();
    projects.ensureProject("project", "Paper");
    projects.setActiveProjectId("project");
    const store = await import("@/lib/research/paper/store");
    const spec = fixtureSpec();
    const first = mergeReported(store.emptyPaperFacts(), session, spec, [record("paper", [extracted()])]);
    await store.savePaperFacts("project", "s", first);
    const kept = await store.loadPaperFacts("project", "s");
    expect(kept.reported[0].status).toBe("needs-review");
    await store.savePaperFacts("project", "s", { ...kept, reported: [{ ...kept.reported[0], status: "confirmed" }] });
    const again = mergeReported(await store.loadPaperFacts("project", "s"), session, spec, [record("paper", [extracted()])]);
    expect(again.reported).toHaveLength(1);
    expect(again.reported[0].status).toBe("confirmed");
    await projects.flushPendingProjectWrites();
    projects.setActiveProjectId(null);
  });
});

describe("a number and its quote", () => {
  it("says when the quote does not contain the number", async () => {
    const { quoteHoldsValue } = await import("@/lib/research/paper/facts");
    const entry = (value: number, ...quotes: string[]) => ({ value, evidence: quotes.map((quote) => ({ quote }) as never) });
    expect(quoteHoldsValue(entry(8.75, "ResNet 20 0.27M 8.75"))).toBe(true);
    expect(quoteHoldsValue(entry(7.72, "(7.72±0.16)"))).toBe(true);
    expect(quoteHoldsValue(entry(10000, "the 10,000 test images"))).toBe(true);
    expect(quoteHoldsValue(entry(0.47, "NIN", "0.47%"))).toBe(true);
    expect(quoteHoldsValue(entry(93.2, "The CIFAR-10 dataset is composed of 10 classes"))).toBe(false);
    expect(quoteHoldsValue(entry(8.7, "8.75"))).toBe(false);
    expect(quoteHoldsValue(entry(1, ""))).toBe(false);
  });
});

describe("the experiment card as a PDF", () => {
  it("writes every line, wrapped, over as many pages as it needs", () => {
    const rows = Array.from({ length: 80 }, (_, i) => ({ section: i < 40 ? ("Data" as const) : ("Training" as const), label: `Field ${i}`, value: i === 3 ? "a very long value ".repeat(30) : `value ${i}`, status: "paper" as const, evidence: [] }));
    const read = readPdfText(cardPdf("ResNet on CIFAR-10", rows));
    expect(read.pages).toBeGreaterThan(1);
    const text = read.text.flat();
    expect(text).toContain("ResNet on CIFAR-10");
    expect(text).toContain("Field 79");
    expect(text.filter((line) => line.includes("a very long value")).length).toBeGreaterThan(3);
  });
});
