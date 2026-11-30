// A model on this computer, marked on the canvas copilot's tasks (module plan M12 §4.6): the same tasks the typed grammar is measured on (__tests__/canvasCopilot/tasks.ts), asked of
// the model through the very code the canvas bar uses (askLocalModel), one retry allowed as in the app. Skipped unless DLWAY_LIVE_LOCAL_MODEL names the server and
// DLWAY_LIVE_LOCAL_MODEL_NAME the model:
//
//   DLWAY_LIVE_LOCAL_MODEL=http://127.0.0.1:11434 DLWAY_LIVE_LOCAL_MODEL_NAME=qwen2.5:3b npx vitest run __tests__/live/canvasCopilot.live.test.ts
//
// DLWAY_LIVE_BROWSER_SHAPE=1 asks with the shape the in-browser model is held to (names of this canvas written in), for a server that stands in for it.
// It prints a table (pass rate by kind, how many needed the retry, time per request) and writes it to docs/canvas-copilot-eval-<date>-<model>.md when DLWAY_LIVE_WRITE_REPORT=1,
// which is how a model gets the tier the Offline AI card could show ("edits and explains", "explains only", "not recommended"). Nothing is asserted about the model's quality:
// the point is the numbers, and one hard rule that holds for every model, that the app never applies a wrong edit unseen (it is always a proposal), is the app's, not the model's.

import { writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { describeCanvas } from "@/components/studio/builder/canvasDescribe";
import { askLocalModel } from "@/components/studio/builder/localCopilot";
import { browserCommandSchema } from "@/lib/ai/canvas/modelCommands";
import { inferGraphShapes, shapeContextFor } from "@/components/studio/builder/shapes";
import { validateGraph } from "@/components/studio/builder/validation";
import { TASKS, fixture, type TaskKind } from "../canvasCopilot/tasks";
import { VOCABULARY, counters, layersOf, mark, type Outcome } from "../canvasCopilot/evaluate";

const origin = process.env.DLWAY_LIVE_LOCAL_MODEL;
const model = process.env.DLWAY_LIVE_LOCAL_MODEL_NAME;
const run = origin && model ? describe : describe.skip;

run("a model on this computer, on the canvas copilot's tasks", () => {
  it(
    "answers every task, and reports how it did",
    async () => {
      const rows: { id: string; kind: TaskKind; outcome: Outcome; repaired: boolean; ms: number; note: string }[] = [];
      for (const task of TASKS) {
        const graph = fixture(task.fixture);
        const report = inferGraphShapes(graph, shapeContextFor(null, graph.nodes));
        const canvasText = describeCanvas({ graph, report, problems: validateGraph(graph, null) });
        const started = Date.now();
        const result = await askLocalModel({ origin: origin!, model: model!, request: task.request, graph, layers: layersOf(graph), vocabulary: VOCABULARY, canvasText, context: { ids: counters() }, ...(process.env.DLWAY_LIVE_BROWSER_SHAPE === "1" ? { schema: browserCommandSchema(layersOf(graph), VOCABULARY) } : null) });
        const ms = Date.now() - started;
        const answer = result.status === "proposal" ? ({ status: "edit", applied: { graph: result.proposal.graph, training: result.proposal.training ?? {} } } as const) : result.status === "reply" ? ({ status: "reply" } as const) : ({ status: "refuse" } as const);
        rows.push({ id: task.id, kind: task.kind, outcome: mark(task, answer), repaired: result.status === "proposal" && result.repaired, ms, note: result.status === "failed" ? result.reason.slice(0, 120) : result.status === "reply" ? result.text.slice(0, 80) : "" });
      }
      const kinds: TaskKind[] = ["typed", "paraphrase", "multi", "clarify", "question"];
      const good = (outcome: Outcome) => outcome === "pass" || outcome === "asked";
      const lines = [
        `# Canvas copilot evaluation: ${model} at ${origin}`,
        "",
        `${new Date().toISOString().slice(0, 10)} · ${rows.length} tasks · tasks in __tests__/canvasCopilot/tasks.ts`,
        "",
        "| Kind | Passed | Needed the retry | Median time |",
        "|---|---|---|---|",
        ...kinds.map((kind) => {
          const mine = rows.filter((r) => r.kind === kind);
          const times = mine.map((r) => r.ms).sort((a, b) => a - b);
          return `| ${kind} | ${mine.filter((r) => good(r.outcome)).length}/${mine.length} | ${mine.filter((r) => r.repaired).length} | ${(times[Math.floor(times.length / 2)] / 1000).toFixed(1)} s |`;
        }),
        "",
        `Edits that were wrong: ${rows.filter((r) => r.outcome === "wrong-edit" || r.outcome === "edited-when-it-should-not").length} (each of these would have been shown to the person as a proposal, never applied).`,
        "",
        "| Task | Outcome | Note |",
        "|---|---|---|",
        ...rows.filter((r) => !good(r.outcome)).map((r) => `| ${r.id} | ${r.outcome} | ${r.note.replace(/\|/g, "/")} |`),
      ];
      console.log(lines.join("\n"));
      if (process.env.DLWAY_LIVE_WRITE_REPORT === "1") writeFileSync(`docs/canvas-copilot-eval-${new Date().toISOString().slice(0, 10)}-${model!.replace(/[^\w.-]+/g, "_")}.md`, `${lines.join("\n")}\n`);
    },
    60 * 60 * 1000,
  );
});
