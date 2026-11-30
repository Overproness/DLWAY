import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { opfsSinks } from "@/lib/net/downloads/sink";
import { idbDownloadStore } from "@/lib/net/downloads/store";
import { downloadId, fetchResumable, forgetDownload, sweepStaleDownloads } from "@/lib/net/downloads/fetchFile";
import { downloadFailure } from "@/lib/huggingface/importJob";

const bytes = (n: number, seed = 3): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed * 7 + (i >> 8)) & 255);
const textOf = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

beforeEach(() => {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  installOpfsShim();
});
afterEach(() => uninstallOpfsShim());

describe("the partial file in this browser's file storage, one file per chunk", () => {
  it("writes chunks where they belong and hands back the whole as one file", async () => {
    const file = await opfsSinks().open("d1");
    const whole = bytes(100);
    await file.writeAt(0, whole.slice(0, 40));
    await file.writeAt(40, whole.slice(40, 80));
    await file.writeAt(80, whole.slice(80));
    expect(file.size).toBe(100);
    expect(same(await textOf(await file.finish()), whole)).toBe(true);
    const read: number[] = [];
    for await (const piece of file.read()) read.push(...piece);
    expect(read).toEqual([...whole]);
  });

  it("carries on in a later visit from the whole chunks that are there", async () => {
    const first = await opfsSinks().open("d2");
    await first.writeAt(0, bytes(50));
    await first.writeAt(50, bytes(50, 9));
    const later = await opfsSinks().open("d2");
    expect(later.size).toBe(100);
    await later.writeAt(100, bytes(10, 5));
    expect(later.size).toBe(110);
  });

  it("does not count a chunk after a gap, and clears it so a later write is not mixed with it", async () => {
    const file = await opfsSinks().open("d3");
    await file.writeAt(0, bytes(10));
    await file.writeAt(20, bytes(10, 4)); // 10..20 never arrived
    expect(file.size).toBe(10);
    const reopened = await opfsSinks().open("d3");
    expect(reopened.size).toBe(10);
    await reopened.writeAt(10, bytes(10, 8));
    await reopened.writeAt(20, bytes(10, 6));
    expect(reopened.size).toBe(30);
    const whole = await textOf(await reopened.finish());
    expect(whole.length).toBe(30);
    expect(same(whole.slice(20), bytes(10, 6))).toBe(true);
  });

  it("truncates to a chunk boundary or inside a chunk", async () => {
    const file = await opfsSinks().open("d4");
    await file.writeAt(0, bytes(30));
    await file.writeAt(30, bytes(30, 2));
    await file.truncate(30);
    expect(file.size).toBe(30);
    expect((await textOf(await file.finish())).length).toBe(30);
    await file.writeAt(30, bytes(30, 2));
    await file.truncate(45);
    expect(file.size).toBe(45);
    const whole = await textOf(await file.finish());
    expect(whole.length).toBe(45);
    expect(same(whole.slice(30), bytes(30, 2).slice(0, 15))).toBe(true);
    await file.truncate(0);
    expect(file.size).toBe(0);
  });

  it("keeps downloads apart, and throws one away without touching another", async () => {
    const a = await opfsSinks().open("a");
    const b = await opfsSinks().open("b");
    await a.writeAt(0, bytes(5));
    await b.writeAt(0, bytes(7));
    await a.discard();
    expect(a.size).toBe(0);
    expect((await opfsSinks().open("b")).size).toBe(7);
    expect((await opfsSinks().open("a")).size).toBe(0);
  });
});

/** A server for one file that answers byte ranges, and can be made to drop its connection. */
function rangeServer(file: Uint8Array) {
  const state = { drops: 0, requests: [] as string[] };
  const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const range = new Headers(init?.headers).get("range");
    state.requests.push(range ?? "none");
    if (state.drops > 0) {
      state.drops--;
      throw new TypeError("Failed to fetch");
    }
    const m = /^bytes=(\d+)-(\d+)$/.exec(range ?? "");
    if (!m) return new Response(file.slice().buffer, { status: 200, headers: { etag: '"v1"' } });
    const from = Number(m[1]);
    const to = Math.min(Number(m[2]), file.length - 1);
    return new Response(file.slice(from, to + 1).buffer, { status: 206, headers: { "content-range": `bytes ${from}-${to}/${file.length}`, etag: '"v1"' } });
  }) as typeof fetch;
  return { fetchImpl, state };
}

describe("a download kept in this browser's storage", () => {
  it("fetches a file in chunks, checks its size, and gives it back as one file", async () => {
    const file = bytes(2500);
    const { fetchImpl } = rangeServer(file);
    const store = idbDownloadStore();
    const result = await fetchResumable({ id: "f1", url: "https://x.test/f", fetch: fetchImpl, chunkBytes: 1000, store });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.verified).toBe("size");
    expect(same(await textOf(result.blob), file)).toBe(true);
    await forgetDownload("f1", { store });
    expect(await store.get("f1")).toBeNull();
    expect((await opfsSinks().open("f1")).size).toBe(0);
  });

  it("carries on after the connection drops and the page is reloaded, without fetching what it already has", async () => {
    const file = bytes(4000);
    const { fetchImpl, state } = rangeServer(file);
    // First visit: two chunks arrive, then the network goes (every retry fails until the run is stopped).
    const store = idbDownloadStore();
    const controller = new AbortController();
    let chunks = 0;
    const flaky = (async (url: RequestInfo | URL, init?: RequestInit) => {
      if (chunks >= 2) {
        controller.abort();
        throw new TypeError("Failed to fetch");
      }
      chunks++;
      return fetchImpl(url, init);
    }) as typeof fetch;
    const first = await fetchResumable({ id: "f2", url: "https://x.test/big", fetch: flaky, chunkBytes: 1000, signal: controller.signal, store });
    expect(first.ok).toBe(false);
    expect((await store.get("f2"))?.bytesDone).toBe(2000);
    state.requests.length = 0;

    // A later visit: the same download, a fresh page, the network back.
    const second = await fetchResumable({ id: "f2", url: "https://x.test/big", fetch: fetchImpl, chunkBytes: 1000, store });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(state.requests).toEqual(["bytes=2000-2999", "bytes=3000-3999"]);
    expect(same(await textOf(second.blob), file)).toBe(true);
  });

  it("names a download the same way every time for the same address, and differently for another", () => {
    expect(downloadId("hf", "https://a.test/x")).toBe(downloadId("hf", "https://a.test/x"));
    expect(downloadId("hf", "https://a.test/x")).not.toBe(downloadId("hf", "https://a.test/y"));
    expect(downloadId("hf", "https://a.test/x")).not.toBe(downloadId("kg", "https://a.test/x"));
  });
});

describe("downloads nobody asked for again", () => {
  it("clears the ones that stopped more than a week ago, with their chunks, and nothing newer", async () => {
    const store = idbDownloadStore();
    const sinks = opfsSinks();
    const base = { url: "u", total: 10, etag: null, resumable: true, chunkSize: 5, bytesDone: 5, status: "failed" as const, error: "x", note: null, restarts: 0, startedAt: 0 };
    await store.put({ ...base, id: "old", updatedAt: 1000 });
    await store.put({ ...base, id: "recent", updatedAt: 9_000_000 });
    await (await sinks.open("old")).writeAt(0, bytes(5));
    await (await sinks.open("recent")).writeAt(0, bytes(5));
    const removed = await sweepStaleDownloads({ store, sinks, now: 10_000_000, olderThanMs: 5_000_000 });
    expect(removed).toBe(1);
    expect(await store.get("old")).toBeNull();
    expect((await sinks.open("old")).size).toBe(0);
    expect(await store.get("recent")).not.toBeNull();
    expect((await sinks.open("recent")).size).toBe(5);
  });
});

describe("what a failed Hugging Face download says", () => {
  const file = { filename: "train/0000.parquet", url: "https://huggingface.co/x", size: 1, split: "train" } as never;
  it("keeps the Hub's own sentences for a rejected token and a gated dataset", () => {
    expect(downloadFailure(file, "The server refused the download (401).")).toMatchObject({ kind: "auth", status: 401, message: "Hugging Face rejected the token for this dataset." });
    expect(downloadFailure(file, "The server refused the download (403).")).toMatchObject({ kind: "gated", message: "Accept this dataset's terms on huggingface.co, then retry." });
    expect(downloadFailure(file, "The file was not found at that address.")).toMatchObject({ kind: "not-found" });
    expect(downloadFailure(file, "It gave up after 20 tries.")).toMatchObject({ kind: "other", message: "Downloading train/0000.parquet failed: It gave up after 20 tries." });
  });
});
