import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocalModelError, chatStructured, extractJson, forgetSupport, listLocalModels, rememberedSupport } from "@/lib/ai/local/client";
import { MODEL_COMMAND_SCHEMA, modelPrompt, readModelAnswer } from "@/lib/ai/canvas/modelCommands";
import { canvasVocabulary } from "@/lib/ai/canvas/vocabulary";
import type { CanvasLayer } from "@/lib/ai/canvas/commands";

const ORIGIN = "http://127.0.0.1:11434";
const completion = (content: string) => Response.json({ choices: [{ message: { content } }] });

beforeEach(() => forgetSupport());

describe("connecting", () => {
  it("lists the models the server offers, de-duplicated", async () => {
    const fetch = vi.fn(async () => Response.json({ data: [{ id: "qwen2.5:3b" }, { id: "llama3.2:3b" }, { id: "qwen2.5:3b" }, { nope: 1 }] }));
    expect(await listLocalModels({ origin: ORIGIN, fetch })).toEqual(["qwen2.5:3b", "llama3.2:3b"]);
    expect(fetch).toHaveBeenCalledWith(`${ORIGIN}/v1/models`, expect.objectContaining({ method: "GET", credentials: "omit" }));
  });

  it("never calls an address that is not on this computer, whatever it is given", async () => {
    const fetch = vi.fn();
    for (const origin of ["https://api.openai.com", "http://192.168.1.20:11434", "http://my-server.lan:11434", "http://127.0.0.1.evil.test"]) {
      await expect(listLocalModels({ origin, fetch })).rejects.toMatchObject({ code: "not-local" });
      await expect(chatStructured({ origin, fetch }, { model: "m", system: "s", user: "u", schema: {}, schemaName: "x" })).rejects.toMatchObject({ code: "not-local" });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends no credential, cookie or header that identifies the person", async () => {
    const fetch = vi.fn(async () => completion('{"commands":[]}'));
    await chatStructured({ origin: ORIGIN, fetch }, { model: "m", system: "s", user: "u", schema: { type: "object" }, schemaName: "x" });
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.credentials).toBe("omit");
    expect(Object.keys(init.headers as Record<string, string>).map((k) => k.toLowerCase()).sort()).toEqual(["accept", "content-type"]);
  });

  it("says what to check when the server cannot be reached", async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const error = await listLocalModels({ origin: ORIGIN, fetch }).catch((e) => e);
    expect(error).toBeInstanceOf(LocalModelError);
    expect(error.code).toBe("unreachable");
    expect(error.message).toMatch(/running/);
    expect(error.message).toMatch(/OLLAMA_ORIGINS/);
  });

  it("tells a server that is not an OpenAI-compatible one", async () => {
    const fetch = vi.fn(async () => new Response("<html>hello</html>", { status: 200 }));
    await expect(listLocalModels({ origin: ORIGIN, fetch })).rejects.toMatchObject({ code: "bad-response" });
  });

  it("gives up on a model that takes too long, and stops when asked", async () => {
    const hang = (_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
    await expect(listLocalModels({ origin: ORIGIN, fetch: hang, timeoutMs: 20 })).rejects.toMatchObject({ code: "timeout" });
    const controller = new AbortController();
    const pending = listLocalModels({ origin: ORIGIN, fetch: hang, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "aborted" });
  });
});

describe("structured answers", () => {
  const ask = (fetch: (url: string, init?: RequestInit) => Promise<Response>) => chatStructured({ origin: ORIGIN, fetch }, { model: "m", system: "S", user: "U", schema: { type: "object", properties: {} }, schemaName: "edits" });
  const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

  it("asks for the answer under a JSON schema first, with temperature 0", async () => {
    const fetch = vi.fn(async () => completion('{"commands":[]}'));
    const answer = await ask(fetch);
    expect(answer.support).toBe("schema");
    const body = bodyOf(fetch.mock.calls[0]);
    expect(body).toMatchObject({ model: "m", temperature: 0, stream: false, response_format: { type: "json_schema", json_schema: { name: "edits", strict: true } } });
    expect(body.messages[0]).toEqual({ role: "system", content: "S" });
  });

  it("falls back to a plain JSON object, then to checked text, and remembers what the server took", async () => {
    const formats: string[] = [];
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(init!.body as string);
      const kind = body.response_format?.type ?? "none";
      formats.push(kind);
      if (kind !== "none") return new Response("response_format is not supported", { status: 400 });
      return completion('Sure! ```json\n{"commands":[]}\n```');
    });
    const answer = await ask(fetch);
    expect(formats).toEqual(["json_schema", "json_object", "none"]);
    expect(answer).toMatchObject({ support: "none", json: { commands: [] } });
    // With no constraint from the server, the prompt carries the shape.
    expect(bodyOf(fetch.mock.calls[2]).messages[0].content).toMatch(/Answer with ONE JSON object/);
    expect(rememberedSupport(ORIGIN, "m")).toBe("none");
    formats.length = 0;
    await ask(fetch);
    expect(formats).toEqual(["none"]);
  });

  it("asks the model not to think first, and leaves that out for a server that refuses it", async () => {
    const plain = vi.fn(async () => completion('{"commands":[]}'));
    await ask(plain);
    expect(bodyOf(plain.mock.calls[0]).reasoning_effort).toBe("none");

    forgetSupport();
    const sent: (string | undefined)[] = [];
    const strict = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(init!.body as string);
      sent.push(body.reasoning_effort);
      return body.reasoning_effort ? new Response("unknown field reasoning_effort", { status: 400 }) : completion('{"commands":[]}');
    });
    await expect(ask(strict)).resolves.toMatchObject({ support: "schema" });
    expect(sent).toEqual(["none", "none", "none", undefined]);
    sent.length = 0;
    await ask(strict);
    expect(sent).toEqual([undefined]);
  });

  it("does not try plainer forms for a missing model or a server error", async () => {
    const missing = vi.fn(async () => new Response("model not found", { status: 404 }));
    await expect(ask(missing)).rejects.toMatchObject({ code: "refused", message: expect.stringMatching(/no model called “m”/) });
    expect(missing).toHaveBeenCalledTimes(1);
    const broken = vi.fn(async () => new Response("boom", { status: 500 }));
    await expect(ask(broken)).rejects.toMatchObject({ code: "refused" });
    expect(broken).toHaveBeenCalledTimes(1);
  });

  it("carries a repair attempt as the model's own earlier answer and what was wrong with it", async () => {
    const fetch = vi.fn(async () => completion('{"commands":[]}'));
    await chatStructured({ origin: ORIGIN, fetch }, { model: "m", system: "S", user: "U", schema: {}, schemaName: "x", repair: { previous: '{"bad":1}', problems: "no such layer" } });
    const messages = bodyOf(fetch.mock.calls[0]).messages;
    expect(messages.slice(-2).map((m: { role: string }) => m.role)).toEqual(["assistant", "user"]);
    expect(messages[messages.length - 2].content).toBe('{"bad":1}');
    expect(messages[messages.length - 1].content).toMatch(/no such layer/);
  });

  it("finds the JSON in a fence or after a line of chat", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('Here you go:\n```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(extractJson('Okay. {"a":3} Hope that helps')).toEqual({ a: 3 });
    expect(() => extractJson("no json here")).toThrow(LocalModelError);
  });
});

describe("reading what a model says", () => {
  const vocabulary = canvasVocabulary();
  const layers: CanvasLayer[] = [
    { id: "in", name: "Input", type: "input" },
    { id: "c1", name: "Conv2D 1", type: "conv2d" },
    { id: "p1", name: "MaxPool2D 1", type: "max_pool2d" },
    { id: "fl", name: "Flatten", type: "flatten" },
    { id: "d1", name: "Dense 1", type: "dense" },
    { id: "d2", name: "Dense 2", type: "dense" },
  ];
  const read = (json: unknown) => readModelAnswer(json, layers, vocabulary);

  it("turns each edit into the command the typed grammar would have made", () => {
    expect(read({ commands: [{ op: "add", layer: "Dropout", fields: { p: 0.3 }, after: "Dense 1" }] })).toEqual({
      status: "commands",
      commands: [{ op: "add", type: "dropout", fields: { p: 0.3 }, position: { at: "after", ref: { id: "d1", name: "Dense 1" } } }],
    });
    expect(read({ commands: [{ op: "set", layer: "dense 2", fields: { neurons: 64, activation: "ReLU" } }] })).toMatchObject({
      status: "commands",
      commands: [{ op: "set", ref: { id: "d2" }, fields: { units: 64, activation: "relu" } }],
    });
    expect(read({ commands: [{ op: "block", block: "conv", fields: { filters: 64 }, between: ["Conv2D 1", "MaxPool2D 1"] }] })).toMatchObject({ status: "commands", commands: [{ op: "block", block: "conv", fields: { filters: 64 }, position: { at: "between" } }] });
    expect(read({ commands: [{ op: "training", epochs: 40, learningRate: 0.0003 }] })).toEqual({ status: "commands", commands: [{ op: "training", settings: { epochs: 40, learningRate: 0.0003 } }] });
    expect(read({ commands: [{ op: "remove", layer: "Flatten" }, { op: "connect", from: "Conv2D 1", to: "Dense 1" }] })).toMatchObject({ status: "commands", commands: [{ op: "remove" }, { op: "connect" }] });
  });

  it("takes a bare kind when only one layer of it is on the canvas, and not otherwise", () => {
    expect(read({ commands: [{ op: "remove", layer: "Flatten" }] })).toMatchObject({ status: "commands" });
    const ambiguous = read({ commands: [{ op: "remove", layer: "Dense" }] });
    expect(ambiguous).toMatchObject({ status: "invalid" });
    expect((ambiguous as { problems: string[] }).problems[0]).toMatch(/fits Dense 1 and Dense 2/);
  });

  it("refuses what the canvas would refuse, in words the model can act on", () => {
    const problems = (json: unknown) => (read(json) as { status: string; problems: string[] }).problems.join(" ");
    expect(problems({ commands: [{ op: "remove", layer: "Dense 9" }] })).toMatch(/there is no layer called “Dense 9”. The layers are Input, Conv2D 1/);
    expect(problems({ commands: [{ op: "add", layer: "Wobble", after: "Dense 1" }] })).toMatch(/“Wobble” is not a kind of layer/);
    expect(problems({ commands: [{ op: "add", layer: "Dropout", fields: { p: 7 }, after: "Dense 1" }] })).toMatch(/p must be between 0 and 1, not 7/);
    expect(problems({ commands: [{ op: "add", layer: "Dropout", fields: { sparkle: 1 }, after: "Dense 1" }] })).toMatch(/no setting called “sparkle”/);
    expect(problems({ commands: [{ op: "set", layer: "Dense 1", fields: { activation: "banana" } }] })).toMatch(/activation must be one of/);
    expect(problems({ commands: [{ op: "add", layer: "Dropout", after: "Dense 1", before: "Dense 2" }] })).toMatch(/one place/);
    expect(problems({ commands: [{ op: "training", epochs: 0 }] })).toMatch(/epochs must be a whole number from 1 to 10,000/);
    expect(problems({ commands: [{ op: "connect", from: "Dense 1", to: "Dense 1" }] })).toMatch(/itself/);
    expect(problems({ commands: [{ op: "block", block: "conv", fields: { colour: 3 } }] })).toMatch(/a block takes filters/);
  });

  it("reports every problem in one answer, so one repair can fix them all", () => {
    const answer = read({ commands: [{ op: "remove", layer: "Nope" }, { op: "add", layer: "Wobble" }] }) as { status: string; problems: string[] };
    expect(answer.status).toBe("invalid");
    expect(answer.problems).toHaveLength(2);
  });

  it("passes a reply through as the model's words, and rejects an empty answer", () => {
    expect(read({ commands: [], reply: "Check the Resources tab." })).toEqual({ status: "reply", text: "Check the Resources tab." });
    expect(read({ commands: [] })).toMatchObject({ status: "invalid" });
    expect(read({ commands: [{ op: "dance" }] })).toMatchObject({ status: "invalid" });
    expect(read("nonsense")).toMatchObject({ status: "invalid" });
    expect(read({ commands: Array.from({ length: 9 }, () => ({ op: "remove", layer: "Flatten" })) })).toMatchObject({ status: "invalid" });
  });

  it("writes a prompt a small model can hold: the request, the canvas, the kinds on it, and the examples", () => {
    const prompt = modelPrompt("Model: 3 layers.\n1. Input", "make it wider", layers, vocabulary);
    expect(prompt.user).toMatch(/Model: 3 layers\.[\s\S]*Request: make it wider/);
    expect(prompt.system).toMatch(/- Dense: units \(1–/);
    expect(prompt.system).toMatch(/- Conv2D: out_channels/);
    expect(prompt.system).toMatch(/add dropout 0.3 after Dense 1 →/);
    // Roughly 4 characters a token: well inside the 1.5k-token budget the plan sets for the instructions.
    expect(prompt.system.length).toBeLessThan(6500);
  });

  it("states the answer's shape as a JSON schema with the same operations the grammar has", () => {
    expect(MODEL_COMMAND_SCHEMA.properties.commands.items.properties.op.enum).toEqual(["add", "block", "remove", "set", "connect", "disconnect", "rename", "training"]);
    expect(MODEL_COMMAND_SCHEMA.required).toEqual(["commands"]);
  });

  it("lists a command's keys in the order the examples write them, since a constrained server allows no other", () => {
    const order = Object.keys(MODEL_COMMAND_SCHEMA.properties.commands.items.properties);
    const examples = modelPrompt("", "", layers, vocabulary).system.split("\n").filter((line) => line.includes(" → {"));
    expect(examples.length).toBeGreaterThan(3);
    for (const line of examples) {
      for (const command of (JSON.parse(line.slice(line.indexOf(" → ") + 3)) as { commands: object[] }).commands) {
        const at = Object.keys(command).map((key) => order.indexOf(key));
        expect(at, line).toEqual([...at].sort((a, b) => a - b));
      }
    }
  });

  it("takes a convolution's own names for a block's filters and kernel", () => {
    expect(read({ commands: [{ op: "block", block: "conv", fields: { out_channels: 64, kernel_size: 5 } }] })).toMatchObject({ status: "commands", commands: [{ op: "block", fields: { filters: 64, kernel: 5 } }] });
  });

  it("takes true and false for a setting that is one of those two, and not for a number", () => {
    expect(read({ commands: [{ op: "set", layer: "Dense 1", fields: { use_bias: false } }] })).toMatchObject({ status: "commands", commands: [{ fields: { use_bias: "false" } }] });
    expect(read({ commands: [{ op: "set", layer: "Dense 1", fields: { units: true } }] })).toMatchObject({ status: "invalid" });
  });
});
