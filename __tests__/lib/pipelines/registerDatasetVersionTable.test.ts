import { describe, it, expect, vi } from "vitest";

// __tests__/setup.ts pre-registers the file formats globally, which is exactly what hid this in
// the live app: there, only DataHub.tsx registers them, so a pipeline run after a reload (before
// the Data Hub chunk ever loads) saw an empty registry. vi.resetModules() gives a genuinely
// fresh, empty registry to prove the module registers what it needs by itself.
describe("registerDatasetVersionTable's format-registry dependency", () => {
  it("registers the file formats on import, without Data Hub having been loaded", async () => {
    vi.resetModules();
    const { getFormat } = await import("@/lib/dataHub/formats/registry");
    expect(getFormat("csv")).toBeUndefined();

    await import("@/lib/pipelines/assets/registerDatasetVersionTable");

    expect(getFormat("csv")?.duckdbReader).toBeTypeOf("function");
  });
});
