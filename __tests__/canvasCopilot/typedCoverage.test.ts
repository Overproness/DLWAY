// What the typed-command grammar does with the evaluation tasks, with no model at all. The plan (M12 §4.5) says it parses "perhaps half" of real edit requests; this measures it.
// Two rules are held to exactly: every task in its own wording is done correctly, and it NEVER makes a wrong edit (when it does not understand, it says so).

import { describe, expect, it } from "vitest";
import { TASKS } from "./tasks";
import { expectedResult, mark, typedAnswer } from "./evaluate";

describe("the tasks themselves", () => {
  it("each expected edit can be made on its fixture, so a failing task is the solver's and not the task's", () => {
    for (const task of TASKS.filter((t) => t.expect)) expect(expectedResult(task), `${task.id}: ${task.request}`).not.toBeNull();
  });

  it("have unique ids and cover every kind", () => {
    expect(new Set(TASKS.map((t) => t.id)).size).toBe(TASKS.length);
    for (const kind of ["typed", "paraphrase", "multi", "clarify", "question"]) expect(TASKS.some((t) => t.kind === kind)).toBe(true);
    expect(TASKS.length).toBeGreaterThanOrEqual(40);
  });
});

describe("the typed grammar on the tasks", () => {
  const results = TASKS.map((task) => ({ task, outcome: mark(task, typedAnswer(task)) }));

  it("does every request in its own wording exactly right", () => {
    for (const r of results.filter((r) => r.task.kind === "typed")) expect(r.outcome, `${r.task.id}: ${r.task.request}`).toBe("pass");
  });

  it("never makes an edit other than the one that was meant, in any wording", () => {
    for (const r of results) expect(r.outcome, `${r.task.id}: ${r.task.request}`).not.toBe("wrong-edit");
  });

  it("never guesses a layer: it asks, or leaves the request to a model, and does not edit on a question", () => {
    // A request with no number in it ("make the conv layer wider") is not one the grammar reads at all, so it is handed on rather than asked about.
    for (const r of results.filter((r) => r.task.kind === "clarify")) expect(["asked", "no-edit"], `${r.task.id}: ${r.task.request}`).toContain(r.outcome);
    expect(results.filter((r) => r.task.kind === "clarify" && r.outcome === "asked").length).toBeGreaterThanOrEqual(3);
    for (const r of results.filter((r) => r.task.kind === "question")) expect(r.outcome, `${r.task.id}: ${r.task.request}`).toBe("pass");
  });

  it("reports how much of the edit requests it handles on its own", () => {
    const edits = results.filter((r) => ["typed", "paraphrase", "multi"].includes(r.task.kind));
    const handled = edits.filter((r) => r.outcome === "pass").length;
    const byKind = Object.fromEntries(["typed", "paraphrase", "multi"].map((kind) => [kind, `${results.filter((r) => r.task.kind === kind && r.outcome === "pass").length}/${results.filter((r) => r.task.kind === kind).length}`]));
    console.log(`typed grammar: ${handled}/${edits.length} edit requests handled with no model (${Math.round((handled / edits.length) * 100)}%); by kind ${JSON.stringify(byKind)}`);
    // The wordings it is built for must all work; of the others, a model is needed, and that is the point of having one.
    expect(handled).toBeGreaterThanOrEqual(TASKS.filter((t) => t.kind === "typed").length);
  });
});
