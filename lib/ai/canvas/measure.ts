// Measuring a connected model on the canvas copilot's tasks (module plan M12 §4.5 layer 5, "tiers by measured ability"): the requests the app would actually send it (those the
// typed commands do not read, and that DLWAY's own checks do not answer as a question) are asked through the very code the canvas bar uses (askLocalModel), and marked as the
// evaluation marks them. The tier says what the model is good for on the canvas; it changes nothing by itself, since every edit is a proposal either way.

import { askLocalModel, type LocalCopilotInput } from "@/components/studio/builder/localCopilot";
import { describeCanvas } from "@/components/studio/builder/canvasDescribe";
import { explainCanvas } from "@/components/studio/builder/canvasExplain";
import { inferGraphShapes, shapeContextFor } from "@/components/studio/builder/shapes";
import { validateGraph } from "@/components/studio/builder/validation";
import { TASKS, VOCABULARY, counters, fixture, layersOf, mark, typedAnswer, type CopilotTask, type Outcome } from "./evalSuite";

export type CanvasTier = "edits" | "careful" | "not-recommended";

export interface CanvasMeasure {
  origin: string;
  model: string;
  /** Milliseconds since 1970. */
  at: number;
  /** Requests the model was asked (the ones the app would send it). */
  asked: number;
  passed: number;
  /** Edits that came out wrong, or an edit where it should have asked or done nothing. */
  wrong: number;
  /** Answers that could not be used, even after the retry. */
  unusable: number;
  medianMs: number;
  tier: CanvasTier;
}

export const TIER_TEXT: Record<CanvasTier, { label: string; note: string }> = {
  edits: { label: "Good for edits on the canvas", note: "Most of what the typed commands do not read comes out right. Every edit is still shown before it changes anything." },
  careful: { label: "Edits often wrong: check each", note: "Every edit is shown before it changes anything, so nothing slips in, but look at each proposal. The typed commands are surer." },
  "not-recommended": { label: "Not recommended for edits", note: "Use the typed commands for edits. Questions about the model are answered from DLWAY's own checks either way." },
};

export function tierOf(passed: number, asked: number, wrong: number): CanvasTier {
  if (asked === 0) return "edits";
  if (passed / asked >= 0.75 && wrong / asked <= 0.2) return "edits";
  return passed / asked >= 0.4 ? "careful" : "not-recommended";
}

/** The tasks the app would send a model: not read by the typed commands, not answered by DLWAY's checks. */
export function modelTasks(): CopilotTask[] {
  return TASKS.filter((task) => {
    if (typedAnswer(task).status !== "none") return false;
    const graph = fixture(task.fixture);
    const report = inferGraphShapes(graph, shapeContextFor(null, graph.nodes));
    return explainCanvas(task.request, { graph, report, problems: validateGraph(graph, null, {}, report) }) === null;
  });
}

export interface MeasureInput {
  origin: string;
  model: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** The in-browser model: the shape it is held to, and how it is asked. */
  browser?: { schema: (layers: ReturnType<typeof layersOf>) => LocalCopilotInput["schema"]; chat: NonNullable<LocalCopilotInput["chat"]> };
}

export async function measureLocalModel(input: MeasureInput): Promise<CanvasMeasure> {
  const tasks = modelTasks();
  const outcomes: Outcome[] = [];
  const times: number[] = [];
  let unusable = 0;
  for (const task of tasks) {
    input.signal?.throwIfAborted();
    const graph = fixture(task.fixture);
    const layers = layersOf(graph);
    const report = inferGraphShapes(graph, shapeContextFor(null, graph.nodes));
    const canvasText = describeCanvas({ graph, report, problems: validateGraph(graph, null, {}, report) });
    const started = Date.now();
    const result = await askLocalModel({
      origin: input.origin, model: input.model, request: task.request, graph, layers, vocabulary: VOCABULARY, canvasText, context: { ids: counters() }, signal: input.signal,
      ...(input.browser ? { schema: input.browser.schema(layers), chat: input.browser.chat } : null),
    });
    times.push(Date.now() - started);
    if (result.status === "failed") unusable++;
    const answer = result.status === "proposal" ? ({ status: "edit", applied: { graph: result.proposal.graph, training: result.proposal.training ?? {} } } as const) : result.status === "reply" ? ({ status: "reply" } as const) : ({ status: "refuse" } as const);
    outcomes.push(mark(task, answer));
    input.onProgress?.(outcomes.length, tasks.length);
  }
  const passed = outcomes.filter((o) => o === "pass" || o === "asked").length;
  const wrong = outcomes.filter((o) => o === "wrong-edit" || o === "edited-when-it-should-not").length;
  const sorted = [...times].sort((a, b) => a - b);
  return { origin: input.origin, model: input.model, at: Date.now(), asked: tasks.length, passed, wrong, unusable, medianMs: sorted[Math.floor(sorted.length / 2)] ?? 0, tier: tierOf(passed, tasks.length, wrong) };
}

const KEY = "dlway:canvas-model-measures";

export function readMeasure(origin: string, model: string): CanvasMeasure | null {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, CanvasMeasure>;
    return all[`${origin}|${model}`] ?? null;
  } catch {
    return null;
  }
}

export function saveMeasure(measure: CanvasMeasure): void {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, CanvasMeasure>;
    all[`${measure.origin}|${measure.model}`] = measure;
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // storage refused: the measure is still shown until the page closes
  }
}
