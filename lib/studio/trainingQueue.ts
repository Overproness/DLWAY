import { assertDatasetAvailable } from "@/lib/dataHub/dependencies";
// Training runs waiting their turn.
//
// A browser has one TF.js runner and one GPU budget (lib/runtime/tfjsLease.ts, the Code editor's single
// worker), so two trainings cannot truly run at once. What a person wants from "train these two models
// on these two versions" is to ask for both now and come back to both — that is what this is. An entry
// is a complete description of one run, copied when it was asked for: the design as it was then, the
// settings, and which version of which dataset. When the runner is free the next entry for the open
// project is handed to it exactly as the Train button would hand it, and the run is bound to the
// entry's project, design and dataset version (lib/ml/runContext.ts) like any other.
//
// What waits here is a list of things not yet done, not progress: it is not kept across a reload.
// A run that finishes is kept the usual way — as a `trainingRun` and a model in its project.
//
// Entries run one project at a time: the runner reads the open project's datasets and writes its model
// folder, so an entry for another project waits until that project is open again.

import { useSyncExternalStore } from "react";
import { readDatasetVersionSource } from "@/lib/dataHub/versionSource";
import { toBuilderDataset } from "@/lib/ml/builderDataset";
import { getKeptModel, subscribeKeptModel } from "@/lib/ml/modelSaving";
import { readSavedModel } from "@/lib/ml/readSavedModel";
import { builderRunContext, type DesignSnapshot } from "@/lib/ml/runContext";
import { getActiveProjectId, subscribeProject } from "@/lib/project-store";
import { ensureRunner, getRunConsole, runGeneratedCode, subscribeRunConsole } from "./runConsole";
import type { TrainingSettings } from "@/components/studio/builder/types";

export type QueueStatus = "queued" | "starting" | "running" | "failed" | "cancelled";

export interface QueuedTraining {
  id: string;
  projectId: string;
  /** What the list shows, e.g. "iris-net on v1". */
  label: string;
  /** The name the model is saved under (already named for its dataset version when that is not the current one). */
  modelName: string;
  modelGraphId: string | null;
  /** The graph and settings as they were when the run was asked for. */
  design: DesignSnapshot;
  datasetId: string;
  datasetName: string | null;
  versionId: string;
  versionNumber: number | null;
  currentVersionNumber: number | null;
  status: QueueStatus;
  /** Why it failed or stopped. */
  reason?: string;
  enqueuedAt: number;
  startedAt?: number;
  /** Times the editor was handed this run and did not take it. */
  attempts?: number;
}

export type NewQueuedTraining = Omit<QueuedTraining, "id" | "status" | "reason" | "enqueuedAt" | "startedAt" | "attempts">;

const MAX_HAND_OVER_ATTEMPTS = 3;
/** How long after a run ends to wait for its model to be reported kept, before calling the run a failure. */
let keptGraceMs = 4000;

const EMPTY: QueuedTraining[] = [];
let entries: QueuedTraining[] = EMPTY;
const listeners = new Set<() => void>();

function commit(next: QueuedTraining[]): void {
  entries = next;
  for (const listener of [...listeners]) listener();
}
function patch(id: string, change: Partial<QueuedTraining>): void {
  if (!entries.some((entry) => entry.id === id)) return;
  commit(entries.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)));
}
const find = (id: string) => entries.find((entry) => entry.id === id);

export const getTrainingQueue = (): QueuedTraining[] => entries;

export function subscribeTrainingQueue(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The waiting, running and failed entries, across projects (a view picks its own project's). */
export function useTrainingQueue(): QueuedTraining[] {
  return useSyncExternalStore(subscribeTrainingQueue, getTrainingQueue, () => EMPTY);
}

// ── Asking ───────────────────────────────────────────────────────────────────

let counter = 0;

/** Adds a run to the end of the queue, and starts it if the runner is free. */
export function enqueueTraining(input: NewQueuedTraining): QueuedTraining {
  const entry: QueuedTraining = { ...input, id: `queued-${Date.now().toString(36)}-${++counter}`, status: "queued", enqueuedAt: Date.now() };
  commit([...entries, entry]);
  wire();
  pumpTrainingQueue();
  return entry;
}

/** Takes a run that has not started yet out of the queue. A run that is going is stopped with the run's Stop button. */
export function cancelQueuedTraining(id: string): boolean {
  const entry = find(id);
  if (!entry || (entry.status !== "queued" && entry.status !== "starting")) return false;
  commit(entries.filter((candidate) => candidate.id !== id));
  return true;
}

/** Removes a failed or stopped entry from the list. */
export function dismissQueuedTraining(id: string): boolean {
  const entry = find(id);
  if (!entry || (entry.status !== "failed" && entry.status !== "cancelled")) return false;
  commit(entries.filter((candidate) => candidate.id !== id));
  return true;
}

/** Empties a project's waiting entries. A run already going is left alone. */
export function clearTrainingQueue(projectId: string): number {
  const waiting = entries.filter((entry) => entry.projectId === projectId && (entry.status === "queued" || entry.status === "failed" || entry.status === "cancelled"));
  if (waiting.length === 0) return 0;
  const gone = new Set(waiting.map((entry) => entry.id));
  commit(entries.filter((entry) => !gone.has(entry.id)));
  return waiting.length;
}

// ── Running ──────────────────────────────────────────────────────────────────

let wired = false;
/** Looks again whenever the runner is freed or another project is opened. Set up once, when there is first something to wait for. */
function wire(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  subscribeRunConsole(() => pumpTrainingQueue());
  subscribeProject(() => pumpTrainingQueue());
}

/** True while this module is starting an entry or waiting for one to end. */
let driving = false;

/** Starts the next waiting entry of the open project, if the runner is free. Safe to call at any time. */
export function pumpTrainingQueue(): void {
  if (driving || getRunConsole().running) return;
  const projectId = getActiveProjectId();
  const next = entries.find((entry) => entry.status === "queued" && entry.projectId === projectId);
  if (!next) return;
  driving = true;
  void drive(next).finally(() => {
    driving = false;
    pumpTrainingQueue();
  });
}

const isErrorLine = (line: string) => !line.includes("Stopped by user") && /^\[error\]|^(?:Uncaught\s+)?[A-Za-z]*(?:Error|Exception): |^Traceback \(most recent call last\)/.test(line);

function runEnded(runId: number): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      const console = getRunConsole();
      if (console.runId !== runId || !console.running) {
        stop();
        resolve();
      }
    };
    const stop = subscribeRunConsole(check);
    check();
  });
}

/** Whether the model of run `runId` is reported kept, waiting a moment for a report still on its way. */
function keptSoon(runId: number): Promise<boolean> {
  const there = () => {
    const kept = getKeptModel();
    return !!kept && kept.runId === runId;
  };
  if (there()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (value: boolean) => {
      clearTimeout(timer);
      stop();
      resolve(value);
    };
    const stop = subscribeKeptModel(() => there() && done(true));
    const timer = setTimeout(() => done(false), keptGraceMs);
  });
}

async function drive(entry: QueuedTraining): Promise<void> {
  patch(entry.id, { status: "starting", startedAt: Date.now() });
  const fail = (reason: string) => patch(entry.id, { status: "failed", reason });
  const requeue = (reason?: string) => patch(entry.id, { status: "queued", startedAt: undefined, ...(reason ? { reason } : null) });
  try {
    try { await assertDatasetAvailable(entry.projectId, entry.datasetId, entry.versionId); }
    catch (error) { return fail(`${entry.datasetName ?? "The dataset"}${entry.versionNumber ? ` v${entry.versionNumber}` : ""} could not be read. ${error instanceof Error ? error.message : String(error)}`); }
    const source = await readDatasetVersionSource(entry.projectId, entry.datasetId, entry.versionId);
    if (!source) return fail(`${entry.datasetName ?? "The dataset"}${entry.versionNumber ? ` v${entry.versionNumber}` : ""} could not be read, so there is nothing to train on. It may be too large to hold in memory, or its data may be gone.`);
    if (source.access !== "inline") return fail("That version of the dataset is read in pages, so it cannot be trained on as it is. Materialize a sample of it in the Model Builder first.");
    const dataset = toBuilderDataset(source, { number: entry.versionNumber ?? undefined, current: entry.currentVersionNumber ?? undefined });

    const training = entry.design.training as Partial<TrainingSettings>;
    let startModel: unknown = null;
    if (training.startFrom) {
      startModel = await readSavedModel(training.startFrom);
      if (!startModel) return fail("The saved model this run starts from could not be read.");
    }

    let code: string;
    try {
      const { generateTFJSCode } = await import("@/components/studio/builder/tfCodeGenerator");
      code = generateTFJSCode(entry.design.nodes as never, entry.design.connections as never, dataset, {
        modelName: entry.modelName,
        checkpointFrequency: training.checkpointFrequency,
        resume: training.resume,
        epochs: training.epochs,
        batchSize: training.batchSize,
        shuffle: training.shuffle,
        earlyStopping: { enabled: !!training.earlyStoppingEnabled, patience: training.earlyStoppingPatience },
        ...(training.startFrom ? { startFrom: { name: training.startFrom.replace(/^.*\//, "").replace(/\.json$/, "") } } : null),
      });
    } catch (error) {
      return fail(`Training code cannot be generated: ${error instanceof Error ? error.message : String(error)}`);
    }

    if (!(await ensureRunner("tfjs"))) return fail("The TF.js runtime did not become ready, so training could not start.");
    // Things change while a dataset is read and a runtime starts: the entry may have been taken out, another project opened, or the runner taken.
    if (find(entry.id)?.status !== "starting") return;
    if (getActiveProjectId() !== entry.projectId || getRunConsole().running) return requeue();

    const context = builderRunContext({
      modelGraphId: entry.modelGraphId,
      design: entry.design,
      datasetId: entry.datasetId,
      datasetName: entry.datasetName,
      datasetVersionId: entry.versionId,
      datasetVersionNumber: entry.versionNumber,
    });
    if (!context) return requeue();

    const before = getRunConsole().runId;
    runGeneratedCode(code, "generated_model.js", { name: dataset.name, headers: dataset.headers, records: dataset.records, queryBacked: dataset.queryBacked, databaseToken: dataset.databaseToken, serverDatasetId: dataset.serverDatasetId }, { ...(startModel ? { startModel } : null), context });
    const runId = getRunConsole().runId;
    if (runId === before) {
      // The editor did not take it. A few more tries, in case it was busy for a moment.
      const attempts = (find(entry.id)?.attempts ?? 0) + 1;
      if (attempts >= MAX_HAND_OVER_ATTEMPTS) return fail("The Code editor did not start the run.");
      patch(entry.id, { attempts });
      return requeue();
    }

    patch(entry.id, { status: "running" });
    await runEnded(runId);
    const ended = getRunConsole();
    const lines = ended.runId === runId ? ended.lines : [];
    const stopped = lines.some((line) => line.includes("Stopped by user"));
    const error = [...lines].reverse().find(isErrorLine);
    if (await keptSoon(runId)) {
      commit(entries.filter((candidate) => candidate.id !== entry.id));
    } else if (stopped) {
      patch(entry.id, { status: "cancelled", reason: "Stopped." });
    } else {
      fail(error ?? "The run ended without keeping a model.");
    }
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

/** Test-only: how long to wait for a finished run's model to be reported kept. */
export function setKeptGraceMsForTests(ms: number): void {
  keptGraceMs = ms;
}

/** Test-only: forget every entry and listener. */
export function resetTrainingQueueForTests(): void {
  entries = EMPTY;
  listeners.clear();
  driving = false;
  wired = false;
  counter = 0;
}
