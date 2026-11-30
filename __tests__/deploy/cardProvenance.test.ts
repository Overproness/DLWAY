// The model card's Provenance section (M11 §4.7): what a run recorded about its own reliability (its capsule, whether it was done again, what the check of the data said), shown only
// when it was recorded, never filled in.

import { describe, expect, it } from "vitest";
import { provenanceLines, type Provenance } from "@/lib/deploy/card";
import { gatherProvenance } from "@/lib/deploy/facts";

const HASH = `sha256:${"ab".repeat(32)}`;

describe("what the card says", () => {
  it("says nothing when nothing was recorded", () => {
    expect(provenanceLines(undefined)).toEqual([]);
    expect(provenanceLines({})).toEqual([]);
  });

  it("names the capsule and its seed, and says when a run was not seeded, so cannot be repeated exactly", () => {
    expect(provenanceLines({ capsule: { hash: HASH, seed: 42, seeded: true } })).toEqual([`- **Reproducibility capsule:** \`${HASH.slice(0, 19)}\`, seed 42`]);
    const unseeded = provenanceLines({ capsule: { hash: HASH, seed: null, seeded: false } });
    expect(unseeded[0]).toContain("not seeded, so it cannot be repeated exactly");
  });

  it("gives the verdict of the last time the run was done again, with the date, and the data check with its blocking findings", () => {
    const provenance: Provenance = {
      verification: { verdict: "Reproduced within tolerance", summary: "Accuracy differed by 0.002.", at: Date.UTC(2026, 10, 20) },
      integrity: { score: 49, band: "poor", blocking: 2, trainedAnyway: true },
    };
    const lines = provenanceLines(provenance);
    expect(lines[0]).toBe("- **Done again:** Reproduced within tolerance (2026-11-20). Accuracy differed by 0.002.");
    expect(lines[1]).toBe("- **Check of the data before training:** 49 of 100, poor, 2 blocking findings (trained anyway)");
    expect(provenanceLines({ integrity: { score: 96, band: "good", blocking: 0, trainedAnyway: false } })).toEqual(["- **Check of the data before training:** 96 of 100, good"]);
    expect(provenanceLines({ integrity: { score: 60, band: "fair", blocking: 1, trainedAnyway: false } })[0]).toContain("1 blocking finding");
  });
});

describe("what is gathered from a run", () => {
  it("reads the capsule's hash and seed, the newest verdict that could run, and the data check recorded with the design", () => {
    const meta = {
      capsule: { hash: HASH, training: { seed: 7, seeded: true } },
      verifications: [
        { verdict: "not-reproduced", summary: "Different.", at: 1000 },
        { verdict: "identical", summary: "Same weights.", at: 2000 },
        { verdict: "could-not-run", summary: "No data.", at: 3000 },
      ],
      design: { training: { integrity: { score: 88, band: "good", blocking: ["leak-1"], trainedAnyway: true } } },
    };
    expect(gatherProvenance(meta)).toEqual({
      capsule: { hash: HASH, seed: 7, seeded: true },
      verification: { verdict: "Identical", summary: "Same weights.", at: 2000 },
      integrity: { score: 88, band: "good", blocking: 1, trainedAnyway: true },
    });
  });

  it("leaves out what was not recorded, or is not what it should be, and returns nothing for a run with none of it", () => {
    expect(gatherProvenance({})).toBeUndefined();
    expect(gatherProvenance({ capsule: { hash: "not-a-hash" }, verifications: [{ verdict: "could-not-run", summary: "x", at: 1 }], design: { training: {} } })).toBeUndefined();
    expect(gatherProvenance({ capsule: { hash: HASH, training: { seed: null, seeded: false } } })).toEqual({ capsule: { hash: HASH, seed: null, seeded: false } });
  });
});
