import { describe, it, expect, vi, beforeEach } from "vitest";

const loadMock = vi.fn(async () => {});
let storeState: { projectId: string | null; load: typeof loadMock };

vi.mock("@/lib/dataHub/store/datasetStore", () => ({
  useDatasetStore: { getState: () => storeState },
}));

import { ensureDatasetStoreLoaded } from "@/lib/pipelines/assets/ensureDatasetStoreLoaded";

describe("ensureDatasetStoreLoaded", () => {
  beforeEach(() => {
    loadMock.mockClear();
    storeState = { projectId: null, load: loadMock };
  });

  it("does nothing when the store is already bound to this project", async () => {
    storeState = { projectId: "p1", load: loadMock };
    await ensureDatasetStoreLoaded("p1");
    expect(loadMock).not.toHaveBeenCalled();
  });

  it("loads the project when the store isn't bound to any yet (e.g. right after a page reload)", async () => {
    await ensureDatasetStoreLoaded("p1");
    expect(loadMock).toHaveBeenCalledWith("p1");
  });

  it("refuses to flip the store away from a different, open project", async () => {
    storeState = { projectId: "other", load: loadMock };
    await expect(ensureDatasetStoreLoaded("p1")).rejects.toThrow(/different project/);
    expect(loadMock).not.toHaveBeenCalled();
  });
});
