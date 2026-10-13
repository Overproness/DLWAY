import { describe, it, expect } from "vitest";
import { resolveImportMode, SNAPSHOT_MAX_ROWS } from "../../lib/database/snapshotMode";

describe("lib/database/snapshotMode.ts, resolveImportMode", () => {
  it("live: a small preview limit, queryBacked true (stream the full table via the token)", () => {
    expect(resolveImportMode("live")).toEqual({ previewLimit: 200, queryBacked: true });
  });

  it("snapshot: a bounded copy limit, queryBacked false (consumers read the copied rows)", () => {
    expect(resolveImportMode("snapshot")).toEqual({ previewLimit: SNAPSHOT_MAX_ROWS, queryBacked: false });
  });

  it("SNAPSHOT_MAX_ROWS is a real, bounded number", () => {
    expect(SNAPSHOT_MAX_ROWS).toBeGreaterThan(1000);
    expect(SNAPSHOT_MAX_ROWS).toBeLessThanOrEqual(100_000);
  });
});
