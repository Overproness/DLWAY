import { describe, expect, it } from "vitest";
import { cachedResult, createResultCache } from "@/components/studio/dashboard/resultCache";

describe("a visual's numbers in the result cache", () => {
  it("keeps what was worked out, and works it out once", () => {
    const cache = createResultCache<{ rows: number[] }>();
    let computed = 0;
    const compute = () => (computed++, { rows: [1, 2, 3] });
    expect(cachedResult(cache, "k", "ds", compute)).toEqual({ rows: [1, 2, 3] });
    expect(cachedResult(cache, "k", "ds", compute)).toEqual({ rows: [1, 2, 3] });
    expect(computed).toBe(1);
  });

  it("does not keep a visual that worked out to nothing because its rows had not arrived yet", () => {
    // A page just added to the dashboard is drawn before its dataset has loaded: the first time there are no rows. When they arrive the same key must be worked out again, not answered with that emptiness.
    const cache = createResultCache<{ rows: number[] }>();
    let loaded = false;
    const compute = () => ({ rows: loaded ? [4, 5] : [] });
    const keep = (value: { rows: number[] }) => value.rows.length > 0;
    expect(cachedResult(cache, "k", "ds", compute, keep)).toEqual({ rows: [] });
    loaded = true;
    expect(cachedResult(cache, "k", "ds", compute, keep)).toEqual({ rows: [4, 5] });
    // And now that there are rows, they are kept.
    loaded = false;
    expect(cachedResult(cache, "k", "ds", compute, keep)).toEqual({ rows: [4, 5] });
  });
});
