import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { opfsSinks } from "@/lib/net/downloads/sink";
import { idbDownloadStore } from "@/lib/net/downloads/store";
import { downloadId, sweepStaleDownloads } from "@/lib/net/downloads/fetchFile";
import { deleteKeptDownload, describeDownload, listKeptDownloads } from "@/lib/net/downloads/kept";
import { browserParts } from "@/lib/storage/browserBreakdown";
import type { DownloadRecord } from "@/lib/net/downloads/types";

beforeEach(() => {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  installOpfsShim();
});
afterEach(() => uninstallOpfsShim());

const kaggleUrl = "/api/studio/kaggle/datasets/download-range?ownerSlug=tongpython&datasetSlug=cat-and-dog";
const record = (id: string, patch: Partial<DownloadRecord> = {}): DownloadRecord => ({
  id,
  url: kaggleUrl,
  total: 300,
  etag: null,
  resumable: true,
  chunkSize: 100,
  bytesDone: 300,
  status: "done",
  error: null,
  note: null,
  restarts: 0,
  startedAt: 1_000,
  updatedAt: 1_000,
  ...patch,
});
async function keep(id: string, sizes: number[]): Promise<void> {
  const file = await opfsSinks().open(id);
  let at = 0;
  for (const size of sizes) {
    await file.writeAt(at, new Uint8Array(size).fill(7));
    at += size;
  }
}

describe("naming a download", () => {
  it("says which Kaggle dataset a download was", () => {
    expect(describeDownload(kaggleUrl)).toBe("Kaggle: tongpython/cat-and-dog");
  });
  it("names another file by where it came from", () => {
    expect(describeDownload("https://huggingface.co/datasets/owner/name/resolve/main/data.parquet")).toBe("huggingface.co · main/data.parquet");
    expect(describeDownload("not a url at all")).toBeTypeOf("string");
  });
});

describe("the downloads this browser is holding", () => {
  it("lists a finished download's pieces with their size and what it was", async () => {
    const id = downloadId("kaggle", "tongpython/cat-and-dog");
    await keep(id, [100, 100, 100]);
    await idbDownloadStore().put(record(id));
    const kept = await listKeptDownloads({ now: 5_000 });
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ id, label: "Kaggle: tongpython/cat-and-dog", bytes: 300, files: 3, total: 300, status: "done", active: false });
  });

  it("lists pieces that have no record, as left over, and the largest first", async () => {
    await keep("small-one", [10]);
    await keep("leftover-big", [500, 500]);
    const kept = await listKeptDownloads();
    expect(kept.map((d) => [d.id, d.bytes, d.status])).toEqual([
      ["leftover-big", 1000, null],
      ["small-one", 10, null],
    ]);
    expect(kept[0].label).toMatch(/left behind/);
  });

  it("calls a download that moved a moment ago active, and one a stopped session left, not", async () => {
    await keep("running", [10]);
    await keep("stopped", [10]);
    await idbDownloadStore().put(record("running", { status: "downloading", updatedAt: 499_000 }));
    await idbDownloadStore().put(record("stopped", { status: "downloading", updatedAt: 1_000 }));
    const kept = await listKeptDownloads({ now: 500_000 });
    expect(Object.fromEntries(kept.map((d) => [d.id, d.active]))).toEqual({ running: true, stopped: false });
  });

  it("is empty in a browser that has never downloaded anything", async () => {
    expect(await listKeptDownloads()).toEqual([]);
  });

  it("deletes the pieces and the record, and reports what it gave back", async () => {
    await keep("gone", [40, 60]);
    await idbDownloadStore().put(record("gone"));
    const [download] = await listKeptDownloads();
    expect(await deleteKeptDownload(download)).toBe(100);
    expect(await listKeptDownloads()).toEqual([]);
    expect(await idbDownloadStore().get("gone")).toBeNull();
  });

  it("clears a finished download a day after it finished, when the sweep runs", async () => {
    await keep("old", [10]);
    await idbDownloadStore().put(record("old", { updatedAt: 1_000 }));
    expect(await sweepStaleDownloads({ store: idbDownloadStore(), now: 1_000 + 25 * 60 * 60 * 1000 })).toBe(1);
    expect(await listKeptDownloads()).toEqual([]);
  });
});

describe("what the browser's storage is made of", () => {
  it("names the kept downloads and leaves the rest as the app itself", () => {
    const parts = browserParts({
      usageBytes: 221_000_000,
      projectBytes: 190_000,
      modelBytes: 0,
      breakdown: { downloads: [], downloadBytes: 218_000_000, checkpointBytes: 0, otherProjectBytes: 0 },
    });
    expect(parts[0]).toMatchObject({ id: "downloads", bytes: 218_000_000 });
    const app = parts.find((part) => part.id === "app");
    expect(app?.bytes).toBe(221_000_000 - 190_000 - 218_000_000);
  });

  it("never reports less than nothing for the app when the parts add up to more than the browser said", () => {
    const parts = browserParts({ usageBytes: 100, projectBytes: 90, modelBytes: 0, breakdown: { downloads: [], downloadBytes: 50, checkpointBytes: 0, otherProjectBytes: 0 } });
    expect(parts.find((part) => part.id === "app")?.bytes).toBe(0);
  });

  it("shows the project and the models alone while the browser's file storage is still being read", () => {
    const ids = browserParts({ usageBytes: 1000, projectBytes: 10, modelBytes: 20, breakdown: null }).map((part) => part.id).sort();
    expect(ids).toEqual(["app", "models", "project"]);
  });
});
