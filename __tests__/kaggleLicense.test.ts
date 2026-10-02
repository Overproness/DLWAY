import { describe, it, expect } from "vitest";
import { parseKaggleLicenseName } from "../lib/kaggle/client";

describe("parseKaggleLicenseName", () => {
  it("reads the list/view licenseName field", () => {
    expect(parseKaggleLicenseName({ licenseName: "CC0: Public Domain" })).toBe("CC0: Public Domain");
  });

  it("reads the metadata licenses[] shape", () => {
    expect(parseKaggleLicenseName({ licenses: [{ name: "CC-BY-SA-4.0" }] })).toBe("CC-BY-SA-4.0");
  });

  it("prefers licenseName when both are present", () => {
    expect(parseKaggleLicenseName({ licenseName: "MIT", licenses: [{ name: "other" }] })).toBe("MIT");
  });

  it("returns null when no licence is listed", () => {
    expect(parseKaggleLicenseName({})).toBeNull();
    expect(parseKaggleLicenseName({ licenseName: "  " })).toBeNull();
    expect(parseKaggleLicenseName({ licenseName: "Unknown" })).toBeNull();
    expect(parseKaggleLicenseName({ licenses: [{}, { name: 3 }] })).toBeNull();
  });
});
