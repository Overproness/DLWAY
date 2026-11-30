// Questions about the canvas answered from DLWAY's own checks (module plan M12 §4.3 builder.explain, §4.6 explain tasks). An answer passes when it carries the facts the
// evidence holds (the layer's name, the numbers, the cause) and the request is not taken for an edit. No model is involved.
import { describe, expect, it } from "vitest";
import { explainCanvas, isQuestion } from "@/components/studio/builder/canvasExplain";
import { inferGraphShapes, shapeContextFor } from "@/components/studio/builder/shapes";
import { validateGraph } from "@/components/studio/builder/validation";
import type { ModelGraph } from "@/components/studio/builder/types";
import type { XrayFinding } from "@/lib/xray/rules";
import { fixture, TASKS } from "./tasks";

function inputOf(graph: ModelGraph, extra: { selected?: string[]; lastRunError?: string; xray?: XrayFinding[] } = {}) {
  const report = inferGraphShapes(graph, shapeContextFor(null, graph.nodes));
  return { graph, report, problems: validateGraph(graph, null, {}, report), ...extra };
}

/** The MLP fixture with Dense 2 fed by a 3-dimensional tensor: a shape the engine refuses. */
function broken(): ModelGraph {
  const graph = fixture("mlp");
  graph.nodes[0].config.shape = "4,4,2";
  return graph;
}

/** A finding as the last run's X-ray gives it (M10). */
const deadFinding: XrayFinding = { rule: "X-DEAD", severity: "warning", nodeIds: ["d1"], title: "Half the units of Dense 1 are always zero", why: "Its ReLU never fired for them on the probe rows.", fixes: [{ label: "Use LeakyReLU", edits: [] }], evidence: {} } as unknown as XrayFinding;

const EXPLAIN_TASKS: { id: string; graph: () => ModelGraph; request: string; facts: RegExp[]; selected?: string[]; lastRunError?: string; xray?: XrayFinding[] }[] = [
  { id: "x01", graph: () => fixture("cnn"), request: "why is my model slow?", facts: [/weights/, /Dense/, /%/] },
  { id: "x02", graph: () => fixture("cnn"), request: "what does Dropout do?", facts: [/Dropout/i] },
  { id: "x03", graph: () => fixture("mlp"), request: "how many parameters does it have?", facts: [/\d[\d,]* weights/, /Dense 1/] },
  { id: "x04", graph: () => fixture("lstm"), request: "explain the first Dense layer", facts: [/Dense/, /takes/, /gives/, /weights/] },
  { id: "x05", graph: () => fixture("mlp"), request: "what is Dense 2?", facts: [/Dense 2 is a Dense layer/, /takes 32 numbers/, /gives 16 numbers/, /528 weights/] },
  { id: "x06", graph: () => fixture("mlp"), request: "is anything wrong?", facts: [/nothing wrong/] },
  { id: "x07", graph: broken, request: "what's wrong with my model?", facts: [/problem/] },
  { id: "x08", graph: () => fixture("mlp"), request: "why did training fail?", lastRunError: "Error when checking input: expected dense_input to have shape [8] but got array with shape [4]", facts: [/expected dense_input to have shape \[8\]/] },
  { id: "x09", graph: () => fixture("mlp"), request: "explain this", selected: ["d3"], facts: [/Dense 3 is a Dense layer/, /gives 3/] },
  { id: "x10", graph: () => fixture("resnet"), request: "what is Add?", facts: [/element-wise addition/i, /32 × 32 × 64 numbers and 32 × 32 × 64/] },
  { id: "x11", graph: () => fixture("resnet"), request: "explain Conv2D 1", facts: [/Conv2D 1 is a Conv2D layer/, /36,928 weights/, /Filters 64/] },
  { id: "x12", graph: () => fixture("resnet"), request: "how many parameters does it have?", facts: [/74,368 weights/, /Conv2D 1 \(50%\)/] },
  { id: "x13", graph: () => fixture("cnn"), request: "is anything wrong?", facts: [/nothing wrong/] },
  { id: "x14", graph: () => fixture("autoencoder"), request: "how big is my model?", facts: [/437,664 weights/, /Dense 6 \(46%\)/] },
  { id: "x15", graph: () => fixture("autoencoder"), request: "what is Dense 6?", facts: [/takes 256 numbers/, /gives 784 numbers/, /201,488 weights/, /sigmoid/] },
  { id: "x16", graph: () => fixture("transformer"), request: "why is it slow?", facts: [/cannot be counted/, /TransformerEncoder/] },
  { id: "x17", graph: () => fixture("gpt"), request: "how many weights?", facts: [/38,400,000 weights/, /leaves out .*TransformerEncoder/] },
  { id: "x18", graph: () => fixture("transformer"), request: "what is TransformerEncoder?", facts: [/Num Heads 8/, /Num Layers 6/, /not built in browser training/] },
  { id: "x19", graph: () => fixture("cnn"), request: "what does BatchNorm do?", facts: [/batch normalization/i] },
  { id: "x20", graph: () => fixture("lstm"), request: "what is LSTM?", facts: [/takes 128 × 256 numbers/, /788,480 weights/, /Bidirectional true/] },
  { id: "x21", graph: () => fixture("lstm"), request: "explain Embedding", facts: [/lookup table/, /2,560,000 weights/] },
  { id: "x22", graph: () => fixture("cnn"), request: "what is MaxPool2D 2?", facts: [/14 × 14 × 64/, /7 × 7 × 64/] },
  { id: "x23", graph: () => fixture("cnn"), request: "explain the last Dense layer", facts: [/Dense 2/, /gives 10 numbers/, /softmax/] },
  { id: "x24", graph: () => fixture("cnn"), request: "explain the first Conv2D layer", facts: [/Conv2D 1/, /28 × 28 × 1/, /320 weights/] },
  { id: "x25", graph: () => fixture("cnn"), request: "why did training fail?", facts: [/did not stop with an error/] },
  { id: "x26", graph: () => fixture("mlp"), request: "what does Flatten do?", facts: [/flatten all dims except batch/i] },
  { id: "x27", graph: () => fixture("gan"), request: "any problems with Input 2?", facts: [/Input 2: nothing wrong/] },
  { id: "x28", graph: () => fixture("mlp"), request: "is Dense 1 dead?", facts: [/X-ray was off|nothing to say/] },
  { id: "x29", graph: () => fixture("mlp"), request: "is Dense 1 dead?", xray: [deadFinding], facts: [/Half the units of Dense 1 are always zero/, /LeakyReLU/] },
  { id: "x30", graph: () => fixture("lstm"), request: "how many weights does this model have?", facts: [/weights/, /Embedding \(\d+%\)/] },
];

describe("questions about the canvas, answered from the checks", () => {
  for (const task of EXPLAIN_TASKS) {
    it(`${task.id}: ${task.request}`, () => {
      const answer = explainCanvas(task.request, inputOf(task.graph(), { selected: task.selected, lastRunError: task.lastRunError, xray: task.xray }));
      expect(answer, "a question it should answer").not.toBeNull();
      const words = `${answer!.title} ${answer!.text}`;
      for (const fact of task.facts) expect(words).toMatch(fact);
    });
  }

  it("answers the evaluation's question tasks without an edit", () => {
    const questions = TASKS.filter((t) => t.kind === "question");
    const answered = questions.filter((t) => explainCanvas(t.request, inputOf(fixture(t.fixture))) !== null);
    expect(answered.length).toBeGreaterThanOrEqual(3);
  });

  it("leaves every edit request to the grammar and the model", () => {
    const edits = TASKS.filter((t) => t.kind !== "question" && t.kind !== "clarify");
    const taken = edits.filter((t) => explainCanvas(t.request, inputOf(fixture(t.fixture))) !== null).map((t) => t.request);
    expect(taken).toEqual([]);
  });

  it("knows a question from an edit", () => {
    expect(isQuestion("why is Dense 1 red?")).toBe(true);
    expect(isQuestion("add dropout 0.3 after Dense 1")).toBe(false);
    expect(isQuestion("set Dense 1 to 64 units")).toBe(false);
  });
});
