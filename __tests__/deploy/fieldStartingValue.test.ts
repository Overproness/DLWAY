// A deployed page's form starts each number at the median seen in training. A median of an even count is the mean of the two middle values,
// and the page showed 0.5135000000000001 (seen clicking a 64-column model's preview): the starting value is now tidied to 0.5135.
import { describe, expect, it } from "vitest";
import { fieldsFor, rawField } from "@/lib/deploy/signature/resolve";
import type { ColumnProfile } from "@/lib/dataHub/eda";

const profile = (median: number): ColumnProfile[] => [{ header: "p4", kind: "numeric", count: 400, missing: 0, distinct: 400, numeric: { min: 0, max: 0.999, median, mean: 0.5, std: 0.29 } as ColumnProfile["numeric"] }];

describe("a number field's starting value", () => {
  it("is the median without floating-point noise", () => {
    expect((0.513 + 0.514) / 2).toBe(0.5135000000000001);
    expect(fieldsFor(["p4"], profile((0.513 + 0.514) / 2), undefined)[0].default).toBe(0.5135);
    expect(rawField({ name: "p4", type: "float64" } as Parameters<typeof rawField>[0], profile((0.513 + 0.514) / 2), undefined).default).toBe(0.5135);
  });

  it("keeps a median that needs its digits", () => {
    expect(fieldsFor(["p4"], profile(0.123456789), undefined)[0].default).toBe(0.123456789);
    expect(fieldsFor(["p4"], profile(1234567.5), undefined)[0].default).toBe(1234567.5);
  });
});
