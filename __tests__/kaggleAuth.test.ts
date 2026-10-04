import { afterEach, describe, expect, it, vi } from "vitest";
import { getKaggleDatasetDetail, searchKaggleDatasets, verifyKaggleCredential } from "../lib/kaggle/client";

afterEach(() => vi.unstubAllGlobals());

describe("Kaggle API authentication", () => {
  it("reads and paginates the separate file catalogue when view returns no files", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ title: "Iris", files: [], currentVersionNumber: 2 }))
      .mockResolvedValueOnce(Response.json({ datasetFiles: [{ name: "Iris.csv", totalBytes: 5107 }], nextPageToken: "next" }))
      .mockResolvedValueOnce(Response.json({ datasetFiles: [{ name: "database.sqlite", totalBytes: 10240 }] }));
    vi.stubGlobal("fetch", fetcher);
    const detail = await getKaggleDatasetDetail({ key: "KGAT_test-token" }, "uciml", "iris");
    expect(detail.files.map(file => file.name)).toEqual(["Iris.csv", "database.sqlite"]);
    expect(fetcher.mock.calls[2][0]).toContain("pageToken=next");
    expect(detail.currentVersionNumber).toBe(2);
  });
  it("uses bearer authentication for a KGAT token without a username", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    await verifyKaggleCredential({ key: "KGAT_test-token" });
    await searchKaggleDatasets({ key: "KGAT_test-token" }, "iris");
    for (const [, options] of fetcher.mock.calls) expect(options.headers.Authorization).toBe("Bearer KGAT_test-token");
  });

  it("preserves legacy username/key authentication", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    await verifyKaggleCredential({ username: "tester", key: "legacy-key" });
    expect(fetcher.mock.calls[0][1].headers.Authorization).toBe(`Basic ${Buffer.from("tester:legacy-key").toString("base64")}`);
  });

  it("rejects a legacy key without a username before sending it", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(verifyKaggleCredential({ key: "legacy-key" })).rejects.toThrow("username");
    expect(fetcher).not.toHaveBeenCalled();
  });
});
