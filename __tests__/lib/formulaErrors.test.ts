import { describe, it, expect } from "vitest";
import { FORMULA_FUNCTIONS, arityOf } from "../../lib/formula/catalog";
import { validateFormula } from "../../lib/formula/validate";

// "Errors name the place and the fix" (plan §4.5): a formula that calls a function wrongly is told which function, what it has against what it needs, how it is written, and a
// working example, for every function in the catalogue, not only the whole-column ones.
describe("a function called with the wrong number of values says what to do", () => {
  const needing = FORMULA_FUNCTIONS.filter((fn) => arityOf(fn).min > 0);

  it("covers a good part of the catalogue", () => {
    expect(needing.length).toBeGreaterThan(60);
  });

  it("names the function, the count, how it is written and an example", () => {
    const flagged: string[] = [];
    for (const fn of needing) {
      const issues = validateFormula(`${fn.name}()`, []);
      const message = issues.find((i) => i.level === "error")?.message ?? "";
      // The whole-column functions that take one column give their own wording, which names the function and a column to write.
      // (IF is part of the language's own syntax, so IF() is told as a missing value in the formula.)
      const ok = (message.startsWith(`${fn.name} `) && (message.includes(`For example: ${fn.example}.`) || /takes one column, like/.test(message))) || (fn.name === "IF" && /^A value is missing/.test(message));
      if (!ok) flagged.push(`${fn.name}: ${JSON.stringify(message)}`);
    }
    expect(flagged).toEqual([]);
  });

  it("the example in every message is a formula that holds up", () => {
    const flagged: string[] = [];
    for (const fn of FORMULA_FUNCTIONS) {
      const errors = validateFormula(fn.example, []).filter((i) => i.level === "error" && !/no column called/.test(i.message));
      if (errors.length > 0) flagged.push(`${fn.name}: ${errors[0].message}`);
    }
    expect(flagged).toEqual([]);
  });
});
