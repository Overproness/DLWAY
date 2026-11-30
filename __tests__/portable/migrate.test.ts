import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { migrateProject, projectVersionOf, type Migration } from "@/lib/portable/migrate";
import { projectSchema } from "@/lib/portable/schema";

const fixture = (slug: string) => JSON.parse(readFileSync(resolve(process.cwd(), "__tests__/fixtures/portable/v1", slug, "dlway.json"), "utf8"));

describe("format migrations", () => {
  it("reads the version a project says it is, and nothing else for anything unreadable", () => {
    expect(projectVersionOf({ formatVersion: 1 })).toBe(1);
    for (const bad of [null, [], "1", {}, { formatVersion: "1" }, { formatVersion: 1.5 }, { formatVersion: 0 }]) expect(projectVersionOf(bad)).toBeNull();
  });

  it("hands a current project back unchanged, and a golden v1 fixture still validates after it", () => {
    for (const slug of ["iris-mlp", "digits-cnn"]) {
      const json = fixture(slug);
      const result = migrateProject(json);
      expect(result).toMatchObject({ ok: true, from: 1, to: 1, migrated: false });
      if (result.ok) expect(projectSchema.parse(result.json)).toBeTruthy();
    }
  });

  it("keeps an unknown field a later v1.x writer added, so an additive change never needs a migration", () => {
    const json = { ...fixture("iris-mlp"), addedLater: { note: "ignored by readers that do not know it" } };
    const result = migrateProject(json);
    expect(result.ok && result.json.addedLater).toEqual({ note: "ignored by readers that do not know it" });
    expect((projectSchema.parse(json) as Record<string, unknown>).addedLater).toEqual({ note: "ignored by readers that do not know it" });
  });

  it("refuses a newer project and never migrates it", () => {
    const result = migrateProject({ ...fixture("iris-mlp"), formatVersion: 2 });
    expect(result).toMatchObject({ ok: false, reason: "newer", from: 2 });
    expect(!result.ok && result.message).toContain("Update the Studio");
  });

  it("refuses what does not say its version", () => {
    expect(migrateProject({ name: "x" })).toMatchObject({ ok: false, reason: "invalid", from: null });
    expect(migrateProject(null)).toMatchObject({ ok: false, reason: "invalid" });
  });

  describe("with a table of steps", () => {
    const v1ToV2: Migration = (project) => ({ ...project, formatVersion: 2, designs: (project.designs as Record<string, unknown>[]).map((d) => ({ ...d, renamed: d.irHash })) });
    const v2ToV3: Migration = (project) => ({ ...project, formatVersion: 3, migratedTwice: true });

    it("applies each step in order, from the version it starts at, and does not touch its input", () => {
      const input = fixture("iris-mlp");
      const frozen = JSON.stringify(input);
      const result = migrateProject(input, { target: 3, migrations: { 1: v1ToV2, 2: v2ToV3 } });
      expect(result).toMatchObject({ ok: true, from: 1, to: 3, migrated: true });
      if (result.ok) {
        expect(result.json.formatVersion).toBe(3);
        expect(result.json.migratedTwice).toBe(true);
        expect((result.json.designs as { renamed: string }[])[0].renamed).toBe(input.designs[0].irHash);
      }
      expect(JSON.stringify(input)).toBe(frozen);
    });

    it("starts a version-2 project at the second step", () => {
      const result = migrateProject({ formatVersion: 2, designs: [] }, { target: 3, migrations: { 1: v1ToV2, 2: v2ToV3 } });
      expect(result).toMatchObject({ ok: true, from: 2, to: 3 });
    });

    it("says so when a step is missing or does not produce the next version", () => {
      expect(migrateProject(fixture("iris-mlp"), { target: 3, migrations: { 1: v1ToV2 } })).toMatchObject({ ok: false, reason: "gap" });
      expect(migrateProject(fixture("iris-mlp"), { target: 2, migrations: { 1: (p) => ({ ...p }) } })).toMatchObject({ ok: false, reason: "invalid" });
    });
  });
});
