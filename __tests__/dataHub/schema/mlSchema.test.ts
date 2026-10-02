import { describe, it, expect } from "vitest";
import {
  deriveInitialRoles,
  reconcileRoles,
  summarizeRoles,
  uniqueRatioOf,
  nonFeatureColumnNames,
  type ColumnRoleHint,
} from "../../../lib/dataHub/schema/mlSchema";

const hint = (over: Partial<ColumnRoleHint> & { name: string }): ColumnRoleHint => ({
  type: "float64",
  uniqueRatio: 0.5,
  missingRatio: 0,
  ...over,
});

describe("deriveInitialRoles", () => {
  it("marks an *_id column and an all-unique non-float column as id", () => {
    const roles = deriveInitialRoles([
      hint({ name: "patient_id", type: "int64", uniqueRatio: 1 }),
      hint({ name: "code", type: "string", uniqueRatio: 0.99 }),
    ]);
    expect(roles.map((r) => r.role)).toEqual(["id", "id"]);
  });

  it("marks a datetime column or a *_at name as timestamp", () => {
    const roles = deriveInitialRoles([
      hint({ name: "created_at", type: "string" }),
      hint({ name: "signup", type: "datetime" }),
    ]);
    expect(roles.map((r) => r.role)).toEqual(["timestamp", "timestamp"]);
  });

  it("marks a target-ish name as target and email/phone as ignore (PII)", () => {
    const roles = deriveInitialRoles([
      hint({ name: "churn" }),
      hint({ name: "email", type: "string", semanticType: "email" }),
      hint({ name: "phone", type: "string", semanticType: "phone" }),
    ]);
    expect(roles.map((r) => r.role)).toEqual(["target", "ignore", "ignore"]);
  });

  it("marks a group-ish name as group", () => {
    expect(deriveInitialRoles([hint({ name: "cohort_id", type: "int64", uniqueRatio: 0.3 })])[0].role).toBe("group");
  });

  it("leaves a very sparse column unresolved rather than force-fitting it to feature", () => {
    expect(deriveInitialRoles([hint({ name: "notes", type: "string", missingRatio: 0.8 })])[0].role).toBe("unresolved");
  });

  it("everything else defaults to feature", () => {
    const roles = deriveInitialRoles([
      hint({ name: "age", type: "int64", uniqueRatio: 0.4 }),
      hint({ name: "bmi", type: "float64" }),
    ]);
    expect(roles.map((r) => r.role)).toEqual(["feature", "feature"]);
  });
});

describe("reconcileRoles", () => {
  it("keeps a saved role for a still-present column, seeds a new one, drops a gone one", () => {
    const stored = [
      { name: "age", role: "target" as const }, // a deliberate user override
      { name: "removed_col", role: "feature" as const },
    ];
    const reconciled = reconcileRoles(stored, [
      hint({ name: "age", type: "int64" }),
      hint({ name: "new_id", type: "int64", uniqueRatio: 1 }),
    ]);
    expect(reconciled).toEqual([
      { name: "age", role: "target" }, // saved override preserved
      { name: "new_id", role: "id" }, // seeded from heuristic
    ]);
  });
});

describe("summarizeRoles", () => {
  it("counts roles and flags missing / duplicate target", () => {
    const s = summarizeRoles([
      { name: "y", role: "feature" },
      { name: "z", role: "feature" },
      { name: "u", role: "unresolved" },
    ]);
    expect(s.counts.feature).toBe(2);
    expect(s.counts.unresolved).toBe(1);
    expect(s.noTarget).toBe(true);
    expect(s.multipleTargets).toBe(false);
    expect(s.unresolved).toBe(1);
  });

  it("flags more than one target", () => {
    const s = summarizeRoles([
      { name: "a", role: "target" },
      { name: "b", role: "target" },
    ]);
    expect(s.noTarget).toBe(false);
    expect(s.multipleTargets).toBe(true);
  });
});

describe("nonFeatureColumnNames", () => {
  it("returns an empty list when there's no mlSchema at all", () => {
    expect(nonFeatureColumnNames(undefined)).toEqual([]);
  });

  it("returns every column whose role isn't 'feature'", () => {
    const names = nonFeatureColumnNames({
      updatedAt: 0,
      roles: [
        { name: "patient_id", role: "id" },
        { name: "signup_at", role: "timestamp" },
        { name: "cohort", role: "group" },
        { name: "email", role: "ignore" },
        { name: "notes", role: "unresolved" },
        { name: "outcome", role: "target" },
        { name: "age", role: "feature" },
        { name: "bmi", role: "feature" },
      ],
    });
    expect(names.sort()).toEqual(["cohort", "email", "notes", "outcome", "patient_id", "signup_at"].sort());
  });

  it("returns an empty list when every column is 'feature'", () => {
    expect(
      nonFeatureColumnNames({
        updatedAt: 0,
        roles: [
          { name: "age", role: "feature" },
          { name: "bmi", role: "feature" },
        ],
      }),
    ).toEqual([]);
  });
});

describe("uniqueRatioOf", () => {
  it("is distinct non-null values over non-null count", () => {
    expect(uniqueRatioOf([1, 2, 2, 3, null, "", undefined])).toBeCloseTo(3 / 4);
  });
  it("is 0 for an all-null column", () => {
    expect(uniqueRatioOf([null, "", undefined])).toBe(0);
  });
});
