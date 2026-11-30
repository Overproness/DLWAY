// Measuring a model on the canvas tasks from Settings (M12 §4.5 layer 5): the tasks the app would send it, marked as the evaluation marks them, and the tier.
import { describe, expect, it } from "vitest";
import { measureLocalModel, modelTasks, tierOf } from "@/lib/ai/canvas/measure";
import { typedAnswer } from "./evaluate";

describe("which tasks a model is asked", () => {
  it("leaves out what the typed commands read and the questions DLWAY's checks answer", () => {
    const asked = modelTasks();
    expect(asked.length).toBeGreaterThan(5);
    expect(asked.every((t) => typedAnswer(t).status === "none")).toBe(true);
    expect(asked.some((t) => t.kind === "typed")).toBe(false);
    expect(asked.filter((t) => t.kind === "question").length).toBeLessThanOrEqual(1);
  });
});

describe("measuring", () => {
  it("marks a model that does the expected edit every time as good for edits", async () => {
    const asked = modelTasks();
    const result = await measureLocalModel({
      origin: "browser",
      model: "perfect",
      browser: {
        schema: () => ({}),
        // answers each request with the task's own expected edits (or no edit for a clarify or question task)
        chat: async (request) => {
          const task = [...asked].sort((a, b) => b.request.length - a.request.length).find((t) => request.user.includes(t.request))!;
          const json = task.expect ? { commands: task.expect } : { commands: [], reply: task.kind === "clarify" ? "Which one do you mean?" : "Nothing to change." };
          return { json, raw: JSON.stringify(json), support: "schema" as const };
        },
      },
    });
    expect(result.asked).toBe(asked.length);
    expect(result.passed).toBe(asked.length);
    expect(result.wrong).toBe(0);
    expect(result.tier).toBe("edits");
  });

  it("marks a model whose answers cannot be used as not recommended", async () => {
    const result = await measureLocalModel({ origin: "browser", model: "useless", browser: { schema: () => ({}), chat: async () => ({ json: { nonsense: true }, raw: "{}", support: "none" as const }) } });
    expect(result.unusable).toBeGreaterThan(0);
    expect(result.tier).toBe("not-recommended");
  });

  it("draws the line at three in four right, with few wrong edits", () => {
    expect(tierOf(15, 17, 2)).toBe("edits");
    expect(tierOf(11, 17, 6)).toBe("careful");
    expect(tierOf(3, 17, 1)).toBe("not-recommended");
  });
});
