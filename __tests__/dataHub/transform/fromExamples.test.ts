import { describe, it, expect } from "vitest";
import { synthesizeFromExamples, type Row } from "../../../lib/dataHub/transform/fromExamples";

const people: Row[] = [
  { first: "Ada", last: "Lovelace", email: "ada.lovelace@example.com", code: "PAK-12", phone: "0300-1234567" },
  { first: "alan", last: "TURING", email: "alan.turing@maths.org", code: "UK-7", phone: "0321-7654321" },
  { first: "Grace", last: "Hopper", email: "grace@navy.mil", code: "USA-1906", phone: "0345-1112223" },
  { first: "Katherine", last: "Johnson", email: "k.johnson@nasa.gov", code: "USA-1918", phone: "0333-9998887" },
];
const run = (columns: string[], examples: [number, string][], rows = people) => synthesizeFromExamples({ columns, rows, examples: examples.map(([row, output]) => ({ row, output })) });

describe("Column from examples", () => {
  it("joins two columns with a fixed text", () => {
    const out = run(["first", "last"], [[0, "Ada Lovelace"], [2, "Grace Hopper"]]);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.formula).toBe('CONCAT([first], " ", [last])');
    expect(out.outputs).toEqual(["Ada Lovelace", "alan TURING", "Grace Hopper", "Katherine Johnson"]);
    expect(out.description).toMatch(/first, then a space, then last/);
  });

  it("takes a part of a column cut at a delimiter", () => {
    const out = run(["email"], [[0, "example.com"], [1, "maths.org"]]);
    expect(out.ok && out.formula).toMatch(/^(SPLIT\(\[email\], "@", 2\)|TEXTAFTER\(\[email\], "@", -1\))$/);
    if (out.ok) expect(out.outputs).toEqual(["example.com", "maths.org", "navy.mil", "nasa.gov"]);
  });

  it("makes initials: the first letter of each, in capitals, and asks about the row where the rules part", () => {
    const first = run(["first", "last"], [[0, "AL"], [2, "GH"]]);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    // "alan" starts with a small letter: the rule that keeps the letter as it is and the one that capitalises it part ways there.
    expect(first.disagreements).toContain(1);
    // A third example for that row settles it.
    const settled = run(["first", "last"], [[0, "AL"], [2, "GH"], [1, "AT"]]);
    expect(settled.ok).toBe(true);
    if (!settled.ok) return;
    expect(settled.outputs).toEqual(["AL", "AT", "GH", "KJ"]);
    expect(settled.formula).toMatch(/UPPER\(LEFT\(\[first\], 1\)\)/);
  });

  it("fixes capitals: a name as a name", () => {
    const out = run(["first"], [[1, "Alan"]]);
    expect(out.ok && out.formula).toBe("PROPER([first])");
    const upper = run(["last"], [[0, "LOVELACE"], [1, "TURING"]]);
    expect(upper.ok && upper.formula).toBe("UPPER([last])");
  });

  it("builds an address from a name and a fixed domain, keeping text the examples share", () => {
    const out = run(["first", "last"], [[0, "ada.lovelace@corp.com"], [2, "grace.hopper@corp.com"]]);
    // first/last in small letters joined with a dot, then the fixed @corp.com
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.outputs[3]).toBe("katherine.johnson@corp.com");
    expect(out.outputs[1]).toBe("alan.turing@corp.com");
  });

  it("reads a number-like value cut at a hyphen, and the last few letters", () => {
    const code = run(["code"], [[0, "12"], [1, "7"]]);
    expect(code.ok && code.formula).toMatch(/^(SPLIT\(\[code\], "-", 2\)|TEXTAFTER\(\[code\], "-", -1\))$/);
    const country = run(["code"], [[0, "PAK"], [1, "UK"]]);
    expect(country.ok && country.formula).toBe('SPLIT([code], "-", 1)');
  });

  it("asks for another example where two good rules disagree", () => {
    // One example: "A" could be the first letter of first, or of last; row 2 is where they differ.
    const rows: Row[] = [{ a: "Ann", b: "Abel" }, { a: "Bob", b: "Cole" }, { a: "Cat", b: "Dunn" }];
    const out = run(["a", "b"], [[0, "A"]], rows);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.disagreements.length).toBeGreaterThan(0);
    expect(out.rules).toBeGreaterThan(1);
  });

  it("escapes quotes in fixed text and refuses what cannot be made", () => {
    const out = run(["first"], [[0, 'say "Ada"'], [1, 'say "alan"']]);
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.outputs[2]).toBe('say "Grace"');
    expect(run(["first"], [[0, "zzz"]])).toMatchObject({ ok: false });
    expect(run(["first"], [[0, "Ada"], [1, "Zed"]])).toMatchObject({ ok: false, reason: expect.stringMatching(/No single rule/) });
    expect(run([], [[0, "x"]])).toMatchObject({ ok: false, reason: expect.stringMatching(/at least one column/) });
    expect(run(["first"], [])).toMatchObject({ ok: false, reason: expect.stringMatching(/at least one row/) });
    expect(run(["first"], [[0, ""]])).toMatchObject({ ok: false });
  });

  it("does not build a rule out of fixed text alone", () => {
    expect(run(["first"], [[0, "same"], [1, "same"]])).toMatchObject({ ok: false, reason: expect.stringMatching(/Every example is the same/) });
    expect(run(["first"], [[0, "same"]])).toMatchObject({ ok: false });
  });

  it("copes with numbers and empty cells in the columns", () => {
    const rows: Row[] = [{ id: 7, name: "ab" }, { id: 12, name: null }, { id: 3, name: "cd" }];
    const out = run(["id", "name"], [[0, "ab-7"], [2, "cd-3"]], rows);
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.outputs[0]).toBe("ab-7");
  });
});
