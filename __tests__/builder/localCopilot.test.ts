import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetSupport } from "@/lib/ai/local/client";
import { canvasVocabulary } from "@/lib/ai/canvas/vocabulary";
import type { CanvasLayer } from "@/lib/ai/canvas/commands";
import { askLocalModel, type LocalCopilotResult } from "@/components/studio/builder/localCopilot";
import { describeCanvas } from "@/components/studio/builder/canvasDescribe";
import { isAnnotation, layerNames } from "@/components/studio/builder/nodeMeta";
import { inferGraphShapes, shapeContextFor } from "@/components/studio/builder/shapes";
import { TEMPLATES, instantiateTemplate } from "@/components/studio/builder/templates";
import { validateGraph } from "@/components/studio/builder/validation";
import type { ModelGraph } from "@/components/studio/builder/types";

const ORIGIN = "http://127.0.0.1:11434";
const vocabulary = canvasVocabulary();
const simpleCnn = (): ModelGraph => instantiateTemplate(TEMPLATES.find((t) => t.name.startsWith("Simple CNN"))!);
const layersOf = (graph: ModelGraph): CanvasLayer[] => {
  const names = layerNames(graph.nodes);
  return graph.nodes.filter((n) => !isAnnotation(n.type)).map((n) => ({ id: n.id, name: names.get(n.id)!, type: n.type }));
};
const completion = (answer: unknown) => Response.json({ choices: [{ message: { content: typeof answer === "string" ? answer : JSON.stringify(answer) } }] });

/** A model on this computer that says, in turn, what it is scripted to say. */
function scriptedModel(...answers: unknown[]) {
  const fetch = vi.fn(async (...call: [string, RequestInit?]) => completion(answers[Math.min(fetch.mock.calls.length - 1, answers.length - 1)] ?? call[0]));
  return fetch;
}

function ask(graph: ModelGraph, request: string, fetch: (url: string, init?: RequestInit) => Promise<Response>): Promise<LocalCopilotResult> {
  const layers = layersOf(graph);
  const report = inferGraphShapes(graph, shapeContextFor(null, graph.nodes));
  return askLocalModel({ origin: ORIGIN, model: "qwen2.5:3b", request, graph, layers, vocabulary, canvasText: describeCanvas({ graph, report, problems: validateGraph(graph, null) }), fetch });
}

beforeEach(() => forgetSupport());

describe("the canvas as text", () => {
  it("lists every layer under its canvas name, with its settings and what flows out of it", () => {
    const graph = simpleCnn();
    const text = describeCanvas({ graph, modelName: "digits", report: inferGraphShapes(graph, {}), problems: validateGraph(graph, null), training: { epochs: 10, batchSize: 32 } });
    const lines = text.split("\n");
    expect(lines[0]).toBe("Model “digits”: 10 layers.");
    expect(lines[1]).toMatch(/^1\. Input \(shape=28,28,1\) → 28 × 28 × 1$/);
    expect(text).toMatch(/\n2\. Conv2D 1 \(out_channels=32, kernel_size=3, stride=1, padding=same, activation=relu\) → 28 × 28 × 32/);
    expect(text).toMatch(/Dense 1 \(units=128, activation=relu/);
    expect(text).toMatch(/Training: 10 epochs, batch size 32\./);
    // Weights' initialisers are no part of any request, and a straight chain needs no "from".
    expect(text).not.toMatch(/initializer|←/);
    expect(text.length).toBeLessThan(2500);
  });

  it("says where a merge takes its inputs from, and lists problems", () => {
    const graph = instantiateTemplate(TEMPLATES.find((t) => t.name === "ResNet Block")!);
    const text = describeCanvas({ graph, problems: [{ id: "x", severity: "error", message: "Add has a problem." }] });
    expect(text).toMatch(/Add .*← BatchNorm 2, Input/);
    expect(text).toMatch(/Problems:\n- error: Add has a problem\./);
  });
});

describe("asking the model on this computer", () => {
  it("makes a proposal of the edits a model wrote, and sends everything to the one address", async () => {
    const graph = simpleCnn();
    const fetch = scriptedModel({ commands: [{ op: "add", layer: "Dropout", fields: { p: 0.25 }, after: "Dense 1" }] });
    const result = await ask(graph, "regularise the first dense layer a bit", fetch);
    expect(result).toMatchObject({ status: "proposal", repaired: false });
    if (result.status !== "proposal") throw new Error("unreachable");
    expect(result.proposal.added).toHaveLength(1);
    expect(result.proposal.graph.nodes.find((n) => n.id === result.proposal.added[0])).toMatchObject({ type: "dropout", config: { p: 0.25 } });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.every(([url]) => String(url).startsWith(ORIGIN))).toBe(true);
    // The request carries the canvas as text and the person's words.
    const body = JSON.parse(fetch.mock.calls[0][1]!.body as string);
    expect(body.messages[1].content).toMatch(/Request: regularise the first dense layer a bit/);
    expect(body.messages[1].content).toMatch(/Dense 1 \(units=128/);
  });

  it("tells the model once what was wrong with its answer, and takes the corrected one", async () => {
    const graph = simpleCnn();
    const fetch = scriptedModel({ commands: [{ op: "add", layer: "Dropout", after: "Dense 7" }] }, { commands: [{ op: "add", layer: "Dropout", after: "Dense 1" }] });
    const result = await ask(graph, "add dropout", fetch);
    expect(result).toMatchObject({ status: "proposal", repaired: true });
    expect(fetch).toHaveBeenCalledTimes(2);
    const second = JSON.parse(fetch.mock.calls[1][1]!.body as string).messages;
    expect(second[second.length - 1].content).toMatch(/there is no layer called “Dense 7”/);
    expect(second[second.length - 2]).toMatchObject({ role: "assistant" });
  });

  it("also repairs an edit that would break the model, with the engine's message", async () => {
    const graph = simpleCnn();
    const fetch = scriptedModel({ commands: [{ op: "disconnect", from: "Flatten", to: "Dense 1" }] }, { commands: [{ op: "set", layer: "Dense 1", fields: { units: 64 } }] });
    const result = await ask(graph, "make the first dense layer smaller", fetch);
    expect(result).toMatchObject({ status: "proposal", repaired: true });
    expect(JSON.parse(fetch.mock.calls[1][1]!.body as string).messages.at(-1).content).toMatch(/That would break the model/);
  });

  it("stops after one repair, and says the answer could not be used", async () => {
    const fetch = scriptedModel({ commands: [{ op: "remove", layer: "Nope" }] });
    const result = await ask(simpleCnn(), "remove nope", fetch);
    expect(result).toMatchObject({ status: "failed" });
    expect((result as { reason: string }).reason).toMatch(/even after a second try: .*no layer called “Nope”/);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("shows a model's refusal to edit as its words, never as a change", async () => {
    const result = await ask(simpleCnn(), "why is it slow?", scriptedModel({ commands: [], reply: "Look at the Resources tab." }));
    expect(result).toEqual({ status: "reply", text: "Look at the Resources tab." });
  });

  it("takes an answer that arrives as text around the JSON, from a server that cannot constrain it", async () => {
    const answer = 'Sure:\n```json\n{"commands":[{"op":"set","layer":"Dense 1","fields":{"units":64}}]}\n```';
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => (JSON.parse(init!.body as string).response_format ? new Response("unsupported", { status: 400 }) : completion(answer)));
    const result = await ask(simpleCnn(), "smaller dense", fetch);
    expect(result).toMatchObject({ status: "proposal" });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("reports a server that is not running, in the words that help", async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const result = await ask(simpleCnn(), "add dropout", fetch);
    expect(result).toMatchObject({ status: "failed" });
    expect((result as { reason: string }).reason).toMatch(/Check that it is running/);
  });

  it("does not change the canvas it was given", async () => {
    const graph = simpleCnn();
    const before = JSON.stringify(graph);
    await ask(graph, "remove the dropout", scriptedModel({ commands: [{ op: "remove", layer: "Dropout" }] }));
    expect(JSON.stringify(graph)).toBe(before);
  });
});
