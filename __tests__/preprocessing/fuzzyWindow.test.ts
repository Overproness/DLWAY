// Fuzzy grouping at scale: the banded edit-distance check agrees with the full one, a small block is compared pair by pair as before, and a block too large for that is compared by sorted neighbourhood
// and finds the mistakes planted in it.
import { describe, expect, it } from "vitest";
import { levenshtein, withinDistance } from "../../lib/ml/preprocessing/stringDistance";
import { groupDuplicates, MAX_FUZZY_KEYS } from "../../lib/ml/preprocessing/transforms/cleaning/duplicateGroups";
import { lcg } from "../helpers/classicalHarness";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

const alphabet = "abcdefgh";
const randomWord = (rand: () => number, length: number): string => Array.from({ length }, () => alphabet[Math.floor(rand() * alphabet.length)]).join("");

describe("withinDistance", () => {
  it("says what the full edit distance says, for every limit", () => {
    const rand = lcg(3);
    let agreed = 0;
    for (let i = 0; i < 4000; i++) {
      const a = randomWord(rand, 3 + Math.floor(rand() * 9));
      // Half the pairs are close (a few edits of a), half are unrelated.
      let b = a;
      if (rand() < 0.5) {
        const edits = Math.floor(rand() * 4);
        for (let e = 0; e < edits; e++) {
          const at = Math.floor(rand() * (b.length + 1));
          const how = Math.floor(rand() * 3);
          b = how === 0 ? b.slice(0, at) + randomWord(rand, 1) + b.slice(at) : how === 1 ? b.slice(0, at) + b.slice(at + 1) : b.slice(0, at) + randomWord(rand, 1) + b.slice(at + 1);
        }
      } else b = randomWord(rand, 3 + Math.floor(rand() * 9));
      for (const k of [0, 1, 2, 3]) {
        expect(withinDistance(a, b, k), `${a} / ${b} within ${k}`).toBe(levenshtein(a, b) <= k);
        agreed++;
      }
    }
    expect(agreed).toBe(16000);
  });
});

function table(names: string[], block?: string[]): DataFrame {
  return { rowCount: names.length, columns: [{ name: "name", type: "string", values: names }, ...(block ? [{ name: "zip", type: "string" as const, values: block }] : [])] };
}

describe("groupDuplicates", () => {
  it("compares a small block pair by pair (the same groups as before)", () => {
    const g = groupDuplicates(table(["anna smith", "anna smyth", "bob jones", "bob jones", "carl"]), ["name"], { fuzzy: true, threshold: 1 });
    expect(g.windowedBlocks).toBe(0);
    expect(g.groupOf).toEqual([0, 0, 1, 1, 2]);
    expect(g.skippedFuzzy).toBe(false);
  });

  it("compares a large block by sorted neighbourhood, and finds the mistakes planted in it", () => {
    const rand = lcg(11);
    const count = MAX_FUZZY_KEYS * 4;
    const originals = Array.from({ length: count }, () => randomWord(rand, 10));
    const names = [...originals];
    const planted: number[] = [];
    for (let i = 0; i < count / 4; i++) {
      const source = Math.floor(rand() * count);
      const s = originals[source];
      const at = Math.floor(rand() * s.length);
      names.push(rand() < 0.5 ? s.slice(0, at) + "z" + s.slice(at + 1) : s.slice(0, at) + s.slice(at + 1));
      planted.push(source);
    }
    const g = groupDuplicates(table(names), ["name"], { fuzzy: true, threshold: 1 });
    expect(g.windowedBlocks).toBe(1);
    // Every planted copy lands in the group of its original (the sorted order puts them side by side), and the groups it makes are only those.
    let found = 0;
    planted.forEach((source, k) => (g.groupOf[count + k] === g.groupOf[source] ? found++ : 0));
    expect(found / planted.length).toBeGreaterThan(0.97);
    // The groups are the originals: few words of 10 letters from 8 are within one edit of another by chance, so there are hardly any false joins.
    expect(g.groupCount).toBeLessThanOrEqual(count);
    expect(g.groupCount).toBeGreaterThan(count - 20);
    // Far fewer comparisons than all pairs (about 6 million for this many keys).
    expect(g.comparisons).toBeLessThan((names.length * 70));
  });

  it("blocks keep unlike rows apart: the same name in another block is another customer", () => {
    const g = groupDuplicates(table(["anna smith", "anna smith"], ["10001", "20002"]), ["name"], { fuzzy: true, threshold: 1, blockColumn: "zip", blockLength: 3 });
    expect(g.groupCount).toBe(2);
  });
});
