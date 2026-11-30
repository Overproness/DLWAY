import { describe, expect, it } from "vitest";
import { describeSuspect, labelSuspectsOf, suspectChecks } from "@/lib/ml/errors/labelSuspects";
import type { IntegrityFinding } from "@/lib/dataHub/integrity/types";

const finding = (patch: Partial<IntegrityFinding>): IntegrityFinding =>
  ({ id: "x", check: "L2", category: "labels", severity: "info", title: "", why: "", measure: { affectedRows: 0, share: 0 }, evidence: { limit: 50 }, fixes: [], points: 0, ...patch }) as IntegrityFinding;

describe("label suspects from the Health check", () => {
  it("collects the rows L1 and L2 name, by position, with the checks that name each", () => {
    const suspects = labelSuspectsOf({
      findings: [
        finding({ check: "L1", evidence: { rows: [3, 4], pairs: [[3, 9]], limit: 50 } }),
        finding({ check: "L2", evidence: { rows: [4, 12], limit: 50 } }),
        finding({ check: "S1", evidence: { rows: [1], limit: 50 } } as Partial<IntegrityFinding>),
      ],
    });
    expect([...suspects.keys()].sort((a, b) => a - b)).toEqual([3, 4, 9, 12]);
    expect(suspects.get(4)).toEqual(["L1", "L2"]);
    expect(suspects.has(1)).toBe(false);
  });

  it("marks a row of an evaluation only when its keys are positions", () => {
    const suspects = labelSuspectsOf({ findings: [finding({ check: "L2", evidence: { rows: [7], limit: 50 } })] });
    expect(suspectChecks(suspects, 7, "position")).toEqual(["L2"]);
    expect(suspectChecks(suspects, 8, "position")).toBeNull();
    expect(suspectChecks(suspects, "7", "id")).toBeNull();
    expect(describeSuspect(["L2"])).toMatch(/nearest rows mostly carry another label/);
  });

  it("is empty with no scan", () => {
    expect(labelSuspectsOf(null).size).toBe(0);
  });
});
