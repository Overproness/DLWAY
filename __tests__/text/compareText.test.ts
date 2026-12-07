import { describe, expect, it } from "vitest";
import { compareCodePoints, compareKeyed, compareText, sortKey } from "@/lib/text/compareText";
import { getTransform } from "@/lib/ml/preprocessing/registry";
import type { DataFrame } from "@/lib/ml/preprocessing/types";
import "@/lib/ml/preprocessing/transforms/row/sortRows";

const sorted = (words: string[]) => [...words].sort(compareText);

describe("compareText (docs/native-port/19 D1: ignoring case and accents first, then exactly, by code point)", () => {
  it("puts one word's cases together, uppercase before lowercase", () => {
    expect(sorted(["karachi", "Lahore", "KARACHI", "Karachi", "lahore", "Islamabad"])).toEqual(["Islamabad", "KARACHI", "Karachi", "karachi", "Lahore", "lahore"]);
  });

  it("puts accented letters beside their plain letters, the plain one first", () => {
    expect(sorted(["Éclair", "zebra", "eclair", "Zurich", "zürich"])).toEqual(["eclair", "Éclair", "zebra", "Zurich", "zürich"]);
    expect(sorted(["resume", "résumé", "Resume", "reza", "rèsume"])).toEqual(["Resume", "resume", "rèsume", "résumé", "reza"]);
  });

  it("takes accents off the way DuckDB does: a letter and its mark apart, Hangul and letters with no accent kept, a byte order mark kept", () => {
    expect(sortKey("Éclair")).toBe("eclair");
    expect(sortKey("e\u0301")).toBe("e");
    expect(sortKey("가")).toBe("가");
    expect(sortKey("ø")).toBe("ø");
    expect(sortKey("ﬁ")).toBe("ﬁ");
    expect(sortKey("\ufeffa")).toBe("\ufeffa");
  });

  it("compares digits as text, as a database and pandas do", () => {
    expect(sorted(["z9", "Z10", "z10", "a b", "A  B"])).toEqual(["A  B", "a b", "Z10", "z10", "z9"]);
  });

  it("lower-cases each code point on its own: İ is i, a final sigma stays σ", () => {
    expect(sortKey("İstanbul")).toBe("istanbul");
    expect(sortKey("ΑΣ")).toBe("ασ");
    expect(sortKey("ẞ")).toBe("ß");
    expect(compareText("istanbul", "İstanbul")).toBeLessThan(0);
    expect(compareText("ΑΣ", "ασ")).toBeLessThan(0);
  });

  it("compares by code point, not by UTF-16 unit: a letter outside the BMP follows U+FFFF", () => {
    expect(compareCodePoints("\u{10000}", "\uffff")).toBeGreaterThan(0);
    expect(compareCodePoints("\uffff", "\u{10000}")).toBeLessThan(0);
    expect(compareCodePoints("\ud83d\ude00", "\ud83d\ude01")).toBeLessThan(0);
    expect(compareCodePoints("ab", "abc")).toBeLessThan(0);
    expect(compareCodePoints("", "")).toBe(0);
    expect(compareText("😀", "\ue000")).toBeGreaterThan(0);
  });

  it("is a total order that sorting by (key, text) pairs also gives", () => {
    let seed = 3;
    const next = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const alphabet = ["a", "A", "b", "B", "z", "Z", "é", "É", "ß", "ẞ", "İ", "i", "I", "σ", "Σ", "ς", "0", "9", " ", "-", "😀", "\u{10000}", "\uffff"];
    const words = Array.from({ length: 400 }, () => Array.from({ length: 1 + Math.floor(next() * 5) }, () => alphabet[Math.floor(next() * alphabet.length)]).join(""));
    const byCompare = [...words].sort(compareText);
    const byPairs = words.map((w) => [sortKey(w), w] as const).sort((a, b) => compareKeyed(a[0], a[1], b[0], b[1])).map(([, w]) => w);
    expect(byCompare).toEqual(byPairs);
    for (let i = 0; i + 1 < byCompare.length; i++) expect(compareText(byCompare[i], byCompare[i + 1])).toBeLessThanOrEqual(0);
    for (const a of words.slice(0, 40)) for (const b of words.slice(0, 40)) expect(Math.sign(compareText(a, b)) + 0).toBe(-Math.sign(compareText(b, a)) + 0);
  });
});

describe("the Sort Rows step", () => {
  const sortRows = getTransform("sort-rows")!;
  const frame = (names: (string | number | null)[]): DataFrame => ({
    rowCount: names.length,
    columns: [
      { name: "name", type: "string", values: names },
      { name: "n", type: "float64", values: names.map((_, i) => i) },
    ],
  });
  const order = (names: (string | number | null)[], direction: "asc" | "desc") =>
    sortRows.fitTransform(frame(names), { columns: [{ column: "name", direction }] }).result.df.columns[0].values;

  it("sorts text the way compareText does, an empty cell first when ascending and last when descending", () => {
    const names = ["karachi", null, "Lahore", "KARACHI", "Éclair", "zebra", "lahore"];
    expect(order(names, "asc")).toEqual([null, "Éclair", "KARACHI", "karachi", "Lahore", "lahore", "zebra"]);
    expect(order(names, "desc")).toEqual(["zebra", "lahore", "Lahore", "karachi", "KARACHI", "Éclair", null]);
  });

  it("sorts numbers by size, and numbers among text as text", () => {
    expect(order([10, 9, 100, 1], "asc")).toEqual([1, 9, 10, 100]);
    expect(order(["10", "9", "100", "1"], "asc")).toEqual(["1", "10", "100", "9"]);
  });
});
