import { describe, it, expect } from "vitest";
import { profileColumn, profileTable } from "../../lib/dataHub/eda";

describe("lib/dataHub/eda.ts: DataHubCell widening (null/boolean)", () => {
  it("profileColumn treats a real null as missing, not a crash or a numeric zero", () => {
    const profile = profileColumn("amount", [9.99, null, 29.99]);
    expect(profile.kind).toBe("numeric");
    expect(profile.count).toBe(3);
    expect(profile.missing).toBe(1);
    expect(profile.numeric?.min).toBe(9.99);
    expect(profile.numeric?.max).toBe(29.99);
  });

  it("profileColumn classifies a real boolean column as kind 'boolean' without throwing", () => {
    const profile = profileColumn("active", [true, false, true]);
    expect(profile.kind).toBe("boolean");
    expect(profile.count).toBe(3);
    expect(profile.missing).toBe(0);
    expect(profile.distinct).toBe(2);
  });

  it("profileColumn on a real boolean column mixed with null counts the null as missing, not as a third boolean value", () => {
    const profile = profileColumn("flag", [true, null, false]);
    expect(profile.kind).toBe("boolean");
    expect(profile.missing).toBe(1);
    expect(profile.distinct).toBe(2);
  });

  it("profileColumn on an all-null column reports kind 'empty', matching the all-missing-string case", () => {
    const profile = profileColumn("blank", [null, null, null]);
    expect(profile.kind).toBe("empty");
    expect(profile.missing).toBe(3);
  });

  it("profileTable normalizes a ragged row (missing trailing cell) to an explicit null, not the string \"undefined\"", () => {
    const profiles = profileTable(["a", "b"], [
      [1, 2],
      [3], // ragged — row[1] is undefined
    ]);
    const bProfile = profiles.find((p) => p.header === "b")!;
    expect(bProfile.missing).toBe(1);
  });

  it("profileTable end to end on a mixed numeric/boolean/null table produces one profile per column with correct kinds", () => {
    const profiles = profileTable(
      ["id", "active", "amount"],
      [
        [1, true, 9.99],
        [2, false, null],
        [3, null, 29.99],
      ],
    );
    expect(profiles.map((p) => p.kind)).toEqual(["numeric", "boolean", "numeric"]);
    expect(profiles[1].missing).toBe(1); // the null in the "active" column
    expect(profiles[2].missing).toBe(1); // the null in the "amount" column
  });
});
