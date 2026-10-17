import { beforeEach, describe, expect, it } from "vitest";
import { profileTable } from "@/lib/dataHub/eda";
import { profileAsTable, profileToCsv } from "@/lib/dataHub/profile/report";
import { DEFAULT_STDEV_BASIS, resetStdevBasisCache, setStdevBasis, stdevBasis, stdevOf, subscribeStdevBasis } from "@/lib/dataHub/profile/stdev";

const rows = [[2], [4], [4], [4], [5], [5], [7], [9]];

describe("profile standard deviation basis", () => {
  beforeEach(() => {
    resetStdevBasisCache();
    try {
      globalThis.localStorage?.clear();
    } catch {
      // no storage in this environment: the default is all these tests need
    }
  });

  it("keeps the population figure by default and records how many values it came from", () => {
    const [profile] = profileTable(["x"], rows);
    expect(profile.numeric?.n).toBe(8);
    expect(profile.numeric?.std).toBeCloseTo(2, 10);
    expect(stdevBasis()).toBe(DEFAULT_STDEV_BASIS);
    expect(stdevOf(profile.numeric!, "population")).toBeCloseTo(2, 10);
  });

  it("works out the sample figure from the same profile (divide by n - 1)", () => {
    const [profile] = profileTable(["x"], rows);
    expect(stdevOf(profile.numeric!, "sample")).toBeCloseTo(Math.sqrt(32 / 7), 10);
  });

  it("has no sample figure for a single value, and leaves a profile without its count as measured", () => {
    expect(stdevOf({ std: 0, n: 1 }, "sample")).toBeNull();
    expect(stdevOf({ std: 3 }, "sample")).toBe(3);
  });

  it("writes the chosen basis into the table and the CSV, and says so in the heading", () => {
    const profiles = profileTable(["x"], rows);
    const population = profileAsTable(profiles);
    const sample = profileAsTable(profiles, { stdev: "sample" });
    expect(population.headers).toContain("std dev");
    expect(sample.headers).toContain("std dev (sample)");
    const col = population.headers.indexOf("std dev");
    expect(population.rows[0][col]).toBe(2);
    expect(sample.rows[0][col]).toBeCloseTo(Math.sqrt(32 / 7), 4);
    expect(profileToCsv(profiles, { stdev: "sample" })).toContain("std dev (sample)");
  });

  it("notifies the views when the choice changes", () => {
    let calls = 0;
    const off = subscribeStdevBasis(() => calls++);
    setStdevBasis("sample");
    expect(stdevBasis()).toBe("sample");
    setStdevBasis("population");
    off();
    expect(calls).toBe(2);
    expect(stdevBasis()).toBe("population");
  });
});
