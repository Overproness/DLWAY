// Finding that a scanned page is the wrong way round: only badly read pages are tried turned, and a turn is used only when it reads far better.
import { describe, expect, it } from "vitest";
import { findTurn } from "@/lib/dataHub/parse/ocr/orientation";

const reads = (by: Record<number, number>, words = 40) => {
  const tried: number[] = [];
  return { tried, read: async (turn: number) => (tried.push(turn), { confidence: by[turn] ?? 10, words }) };
};

describe("findTurn", () => {
  it("leaves a page that reads well alone, without trying anything", async () => {
    const r = reads({ 180: 95 });
    expect(await findTurn({ confidence: 80 }, r.read)).toBe(0);
    expect(r.tried).toEqual([]);
  });

  it("turns an upside-down page, and stops at a clearly good turn", async () => {
    const r = reads({ 180: 92 });
    expect(await findTurn({ confidence: 25 }, r.read)).toBe(180);
    expect(r.tried).toEqual([180]);
  });

  it("finds a page scanned sideways", async () => {
    const r = reads({ 180: 20, 90: 30, 270: 88 });
    expect(await findTurn({ confidence: 22 }, r.read)).toBe(270);
  });

  it("does not turn when no turn reads much better, or only a speck", async () => {
    expect(await findTurn({ confidence: 45 }, reads({ 180: 58, 90: 50, 270: 55 }).read)).toBe(0);
    expect(await findTurn({ confidence: 20 }, reads({ 180: 95 }, 2).read)).toBe(0);
  });
});
