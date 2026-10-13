import { describe, it, expect, vi } from "vitest";
import { checkKaggleUpdate, type KaggleRefMarker } from "../../lib/dataHub/kaggleSync";

function mockFetch(body: unknown, status = 200): typeof fetch {
  return vi.fn(async () =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
  ) as unknown as typeof fetch;
}

const baseRef: KaggleRefMarker = { ownerSlug: "owner", datasetSlug: "slug" };

describe("lib/dataHub/kaggleSync.ts, checkKaggleUpdate", () => {
  it("reports update-available when Kaggle's version number is higher than the imported one", async () => {
    const f = mockFetch({ dataset: { currentVersionNumber: 5, lastUpdated: "2026-05-01T00:00:00Z" } });
    const status = await checkKaggleUpdate({ ...baseRef, versionNumber: 3 }, "tok", f);
    expect(status.state).toBe("update-available");
    expect(status.currentVersionNumber).toBe(5);
    expect(status.importedVersionNumber).toBe(3);
    expect(status.reason).toContain("version 5");
  });

  it("reports up-to-date when the imported version number equals Kaggle's current one", async () => {
    const f = mockFetch({ dataset: { currentVersionNumber: 4, lastUpdated: null } });
    const status = await checkKaggleUpdate({ ...baseRef, versionNumber: 4 }, "tok", f);
    expect(status.state).toBe("up-to-date");
  });

  it("reports up-to-date when the imported version number is somehow higher (never re-downgrades)", async () => {
    const f = mockFetch({ dataset: { currentVersionNumber: 2, lastUpdated: null } });
    const status = await checkKaggleUpdate({ ...baseRef, versionNumber: 3 }, "tok", f);
    expect(status.state).toBe("up-to-date");
  });

  it("falls back to comparing lastUpdated timestamps when no version number is on both sides", async () => {
    const f = mockFetch({ dataset: { currentVersionNumber: null, lastUpdated: "2026-06-15T12:00:00Z" } });
    const status = await checkKaggleUpdate({ ...baseRef, upstreamLastUpdated: "2026-01-01T00:00:00Z" }, "tok", f);
    expect(status.state).toBe("update-available");
    expect(status.reason).toContain("after your import");
  });

  it("reports up-to-date via the timestamp fallback when nothing changed upstream", async () => {
    const f = mockFetch({ dataset: { currentVersionNumber: null, lastUpdated: "2026-01-01T00:00:00Z" } });
    const status = await checkKaggleUpdate({ ...baseRef, upstreamLastUpdated: "2026-01-01T00:00:00Z" }, "tok", f);
    expect(status.state).toBe("up-to-date");
  });

  it("reports unknown (not a false up-to-date) when the dataset was imported before any marker was captured", async () => {
    const f = mockFetch({ dataset: { currentVersionNumber: 5, lastUpdated: "2026-05-01T00:00:00Z" } });
    const status = await checkKaggleUpdate(baseRef, "tok", f);
    expect(status.state).toBe("unknown");
    expect(status.reason).toContain("re-import");
  });

  it("reports unknown when Kaggle omitted a version marker in its response", async () => {
    const f = mockFetch({ dataset: { currentVersionNumber: null, lastUpdated: null } });
    const status = await checkKaggleUpdate({ ...baseRef, versionNumber: 3 }, "tok", f);
    expect(status.state).toBe("unknown");
  });

  it("reports unknown on a non-200 response, surfacing the server's error message", async () => {
    const f = mockFetch({ error: "Rate limit exceeded" }, 429);
    const status = await checkKaggleUpdate({ ...baseRef, versionNumber: 3 }, "tok", f);
    expect(status.state).toBe("unknown");
    expect(status.reason).toBe("Rate limit exceeded");
  });

  it("reports unknown (not a crash) when the fetch itself throws", async () => {
    const f = vi.fn(async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const status = await checkKaggleUpdate({ ...baseRef, versionNumber: 3 }, "tok", f);
    expect(status.state).toBe("unknown");
    expect(status.reason).toBe("network down");
  });

  it("calls the detail route with the bearer token and URL-encoded slugs", async () => {
    const f = mockFetch({ dataset: { currentVersionNumber: 1, lastUpdated: null } });
    await checkKaggleUpdate({ ownerSlug: "the owner", datasetSlug: "a/b", versionNumber: 1 }, "mytoken", f);
    expect(f).toHaveBeenCalledWith(
      "/api/studio/kaggle/datasets/the%20owner/a%2Fb",
      { headers: { Authorization: "Bearer mytoken" } },
    );
  });
});
