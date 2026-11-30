import "fake-indexeddb/auto";
import { createHash } from "node:crypto";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { backoffMs, runDownload, type RunDownloadOptions } from "@/lib/net/downloads/manager";
import { Sha256, sha256Hex } from "@/lib/net/downloads/sha256";
import { memorySinks } from "@/lib/net/downloads/sink";
import { idbDownloadStore, memoryDownloadStore } from "@/lib/net/downloads/store";
import { PauseGate } from "@/lib/jobs/pauseGate";
import { makeRandom } from "@/lib/ml/explain/random";

const bytesOf = (n: number, seed = 1): Uint8Array => {
  const random = makeRandom(seed);
  return Uint8Array.from({ length: n }, () => Math.floor(random() * 256));
};
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

interface Served {
  range: string | null;
  ifRange: string | null;
  url: string;
  bytes: number;
}

/** A server for one file that answers byte-range requests the way a CDN does, and can be made to fail, change, or ignore Range. */
function server(initial: Uint8Array, options: { etag?: string; ignoreRange?: boolean; noContentRange?: boolean } = {}) {
  let file = initial;
  let etag = options.etag ?? '"v1"';
  const served: Served[] = [];
  const plan = { dropNext: 0, status: [] as number[], forbidUrl: null as string | null, retryAfter: null as string | null };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const range = headers.get("range");
    const entry: Served = { range, ifRange: headers.get("if-range"), url, bytes: 0 };
    served.push(entry);
    if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (plan.dropNext > 0) {
      plan.dropNext--;
      throw new TypeError("Failed to fetch");
    }
    if (plan.forbidUrl && url === plan.forbidUrl) return new Response("expired", { status: 403 });
    const status = plan.status.shift();
    if (status) return new Response("no", { status, headers: plan.retryAfter ? { "retry-after": plan.retryAfter } : {} });
    const common = { etag, "accept-ranges": options.ignoreRange ? "none" : "bytes" };
    if (!range || options.ignoreRange) {
      entry.bytes = file.length;
      return new Response(file.slice().buffer, { status: 200, headers: { ...common, "content-length": String(file.length) } });
    }
    const m = /^bytes=(\d+)-(\d+)$/.exec(range)!;
    const from = Number(m[1]);
    const to = Math.min(Number(m[2]), file.length - 1);
    if (from >= file.length) return new Response("", { status: 416 });
    // A conditional range whose version no longer matches is answered with the whole file, as the spec says.
    if (entry.ifRange && entry.ifRange !== etag) {
      entry.bytes = file.length;
      return new Response(file.slice().buffer, { status: 200, headers: { ...common, "content-length": String(file.length) } });
    }
    const body = file.slice(from, to + 1);
    entry.bytes = body.length;
    return new Response(body.buffer, { status: 206, headers: { ...common, "content-range": `bytes ${from}-${to}/${file.length}` } });
  }) as typeof fetch;
  return {
    fetch: fetchImpl,
    served,
    plan,
    change(next: Uint8Array, nextEtag: string) {
      file = next;
      etag = nextEtag;
    },
    bytesServed: () => served.reduce((s, r) => s + r.bytes, 0),
  };
}

const quickly = { sleep: async () => {}, now: () => 1_000_000 };
function setup(file: Uint8Array, serverOptions?: Parameters<typeof server>[1]) {
  return { http: server(file, serverOptions), store: memoryDownloadStore(), sinks: memorySinks() };
}
const run = (rig: ReturnType<typeof setup>, extra: Partial<RunDownloadOptions> = {}) =>
  runDownload({ id: "d1", url: "https://cdn.test/file.bin", store: rig.store, sinks: rig.sinks, fetch: rig.http.fetch, chunkBytes: 1000, ...quickly, ...extra });

describe("the incremental SHA-256", () => {
  it("matches the published vectors", () => {
    expect(sha256Hex(new Uint8Array(0))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex(new TextEncoder().encode("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    expect(sha256Hex(new Uint8Array(1_000_000).fill(97))).toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
  });
  it("gives node's answer however the bytes are cut up", () => {
    const data = bytesOf(10_000, 4);
    const random = makeRandom(8);
    for (let round = 0; round < 20; round++) {
      const hasher = new Sha256();
      for (let at = 0; at < data.length; ) {
        const take = 1 + Math.floor(random() * 200);
        hasher.update(data.subarray(at, at + take));
        at += take;
      }
      expect(hasher.hex()).toBe(sha(data));
    }
    for (const n of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 121]) expect(sha256Hex(data.subarray(0, n))).toBe(sha(data.subarray(0, n)));
  });
});

describe("a download", () => {
  it("is fetched in chunks, checked against its published SHA-256, and equal to the file", async () => {
    const file = bytesOf(4500);
    const rig = setup(file);
    const result = await run(rig, { expectedSha256: `sha256:${sha(file)}` });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.verified).toBe("hash");
    expect(result.sha256).toBe(sha(file));
    expect(same(new Uint8Array(await result.blob.arrayBuffer()), file)).toBe(true);
    expect(rig.http.served.map((r) => r.range)).toEqual(["bytes=0-999", "bytes=1000-1999", "bytes=2000-2999", "bytes=3000-3999", "bytes=4000-4499"]);
    expect(rig.http.served.slice(1).every((r) => r.ifRange === '"v1"')).toBe(true);
    expect(result.record).toMatchObject({ status: "done", bytesDone: 4500, total: 4500, resumable: true, restarts: 0 });
  });

  it("is checked by size when the source publishes no hash, and says which check it made", async () => {
    const rig = setup(bytesOf(2500));
    const result = await run(rig);
    expect(result.ok && result.verified).toBe("size");
  });

  it("is refused and thrown away when it does not match its published checksum", async () => {
    const rig = setup(bytesOf(2500));
    const result = await run(rig, { expectedSha256: "0".repeat(64) });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toMatch(/does not match its published checksum/);
    expect(rig.sinks.files.has("d1")).toBe(false);
    expect((await rig.store.get("d1"))!).toMatchObject({ status: "failed", bytesDone: 0 });
  });

  it("reports progress after every chunk", async () => {
    const rig = setup(bytesOf(3000));
    const seen: [number, number | null][] = [];
    await run(rig, { onProgress: (done, total) => seen.push([done, total]) });
    expect(seen.map((s) => s[0])).toEqual([0, 1000, 2000, 3000, 3000]);
    expect(seen[seen.length - 1]).toEqual([3000, 3000]);
  });
});

describe("a dropped connection", () => {
  it("waits, backs off, goes on from the same place and never fetches a byte twice", async () => {
    const file = bytesOf(5000, 2);
    const rig = setup(file);
    const statuses: string[] = [];
    const sleeps: number[] = [];
    let chunks = 0;
    const result = await run(rig, {
      expectedSha256: sha(file),
      sleep: async (ms) => void sleeps.push(ms),
      onStatus: (r) => statuses.push(r.status),
      onProgress: (done) => {
        if (done > 0 && done === ++chunks * 1000 && done === 2000) rig.http.plan.dropNext = 3;
      },
    });
    expect(result.ok).toBe(true);
    expect(statuses).toContain("waiting-for-network");
    expect(sleeps).toEqual([1000, 2000, 4000]);
    // Three requests failed on the way; every byte of the file was sent exactly once.
    expect(rig.http.bytesServed()).toBe(5000);
    expect(rig.http.served.filter((r) => r.range === "bytes=2000-2999")).toHaveLength(4);
  });

  it("ends the wait early when the network comes back", async () => {
    const rig = setup(bytesOf(2000));
    rig.http.plan.dropNext = 1;
    let woke = 0;
    const result = await run(rig, { sleep: () => new Promise(() => {}), networkBack: async () => void woke++ });
    expect(result.ok).toBe(true);
    expect(woke).toBe(1);
  });

  it("gives up after too many failures in a row, and carries on from there when asked again", async () => {
    const file = bytesOf(3000, 3);
    const rig = setup(file);
    let chunk = 0;
    rig.http.plan.dropNext = 0;
    const first = await run(rig, {
      maxAttempts: 3,
      onProgress: (done) => {
        if (done === 1000 && ++chunk === 1) rig.http.plan.dropNext = 99;
      },
    });
    expect(first.ok).toBe(false);
    expect((await rig.store.get("d1"))!).toMatchObject({ status: "failed", bytesDone: 1000 });
    expect((await rig.store.get("d1"))!.note).toMatch(/continues from 1,000 bytes/);
    rig.http.plan.dropNext = 0;
    const second = await run(rig, { expectedSha256: sha(file) });
    expect(second.ok).toBe(true);
    expect(rig.http.bytesServed()).toBe(3000);
  });

  it("backs off 1 s, 2 s, 4 s … up to a minute", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 20].map(backoffMs)).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
  });
});

describe("a reload or a power cut", () => {
  it("continues from the last whole chunk, from the saved record and the partial file, with nothing downloaded twice", async () => {
    const file = bytesOf(6000, 5);
    const rig = setup(file);
    const stop = new AbortController();
    const first = await run(rig, { signal: stop.signal, onProgress: (done) => done === 3000 && stop.abort() });
    expect(first.ok).toBe(false);
    expect(!first.ok && first.paused).toBe(true);
    expect((await rig.store.get("d1"))!).toMatchObject({ status: "paused", bytesDone: 3000 });

    // A new page: nothing in memory but what was stored.
    const second = await run(rig, { expectedSha256: sha(file) });
    expect(second.ok).toBe(true);
    expect(rig.http.served[rig.http.served.length - 3].range).toBe("bytes=3000-3999");
    expect(rig.http.bytesServed()).toBe(6000);
  });

  it("overwrites bytes a cut-off chunk left past the saved position", async () => {
    const file = bytesOf(4000, 6);
    const rig = setup(file);
    const stop = new AbortController();
    await run(rig, { signal: stop.signal, onProgress: (done) => done === 2000 && stop.abort() });
    // The power went while the next chunk was half written.
    const sink = await rig.sinks.open("d1");
    await sink.writeAt(2000, new Uint8Array(500).fill(7));
    const result = await run(rig, { expectedSha256: sha(file) });
    expect(result.ok).toBe(true);
  });

  it("starts again, saying so, when the partial file is gone", async () => {
    const file = bytesOf(3000, 7);
    const rig = setup(file);
    const stop = new AbortController();
    await run(rig, { signal: stop.signal, onProgress: (done) => done === 2000 && stop.abort() });
    rig.sinks.files.delete("d1");
    const result = await run(rig, { expectedSha256: sha(file) });
    expect(result.ok && result.record.note).toMatch(/partly downloaded file was gone/);
    expect(result.ok).toBe(true);
  });
});

describe("a file that changes underneath", () => {
  it("starts again with a note instead of joining two versions", async () => {
    const one = bytesOf(3000, 8);
    const two = bytesOf(3000, 9);
    const rig = setup(one);
    const stop = new AbortController();
    await run(rig, { signal: stop.signal, onProgress: (done) => done === 1000 && stop.abort() });
    rig.http.change(two, '"v2"');
    const result = await run(rig, { expectedSha256: sha(two) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.record.restarts).toBe(1);
    expect(result.record.note).toMatch(/file changed on the server/);
    expect(same(new Uint8Array(await result.blob.arrayBuffer()), two)).toBe(true);
  });
});

describe("a server that cannot resume", () => {
  it("is fetched as one stream, and the record says a drop starts it again", async () => {
    const file = bytesOf(3500, 10);
    const rig = setup(file, { ignoreRange: true });
    const result = await run(rig, { expectedSha256: sha(file) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.record.resumable).toBe(false);
    expect(result.record.note).toMatch(/cannot resume a download/);
    expect(rig.http.served).toHaveLength(1);
    expect(same(new Uint8Array(await result.blob.arrayBuffer()), file)).toBe(true);
  });
});

describe("addresses and servers that misbehave", () => {
  it("asks for a fresh address when a signed one expires", async () => {
    const file = bytesOf(3000, 11);
    const rig = setup(file);
    let renewed = 0;
    const result = await run(rig, {
      url: "https://cdn.test/a?sig=old",
      resolveUrl: async () => `https://cdn.test/a?sig=new${++renewed}`,
      expectedSha256: sha(file),
      onProgress: (done) => {
        if (done === 1000) rig.http.plan.forbidUrl = "https://cdn.test/a?sig=old";
      },
    });
    expect(result.ok).toBe(true);
    expect(renewed).toBe(1);
    expect(rig.http.served.some((r) => r.url.endsWith("sig=new1"))).toBe(true);
  });

  it("waits as long as a busy server asks, then goes on", async () => {
    const rig = setup(bytesOf(1500));
    rig.http.plan.status = [503];
    rig.http.plan.retryAfter = "7";
    const sleeps: number[] = [];
    const result = await run(rig, { sleep: async (ms) => void sleeps.push(ms) });
    expect(result.ok).toBe(true);
    expect(sleeps).toEqual([7000]);
  });

  it("stops at once for a file that is not there", async () => {
    const rig = setup(bytesOf(100));
    rig.http.plan.status = [404];
    const result = await run(rig);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toBe("The file was not found at that address.");
    expect(rig.http.served).toHaveLength(1);
  });
});

describe("what the person controls", () => {
  it("holds while the connection is metered and goes on when it is not", async () => {
    const rig = setup(bytesOf(2000));
    let checks = 0;
    const statuses: string[] = [];
    const result = await run(rig, { controls: { metered: () => ++checks <= 3 }, onStatus: (r) => statuses.push(`${r.status}:${r.note ?? ""}`) });
    expect(result.ok).toBe(true);
    expect(statuses.some((s) => s.startsWith("paused:Waiting for a connection that is not metered"))).toBe(true);
    expect(rig.http.served[0].range).toBe("bytes=0-999");
  });

  it("waits for a start time", async () => {
    const rig = setup(bytesOf(1000));
    let clock = 1_000_000;
    const slept: number[] = [];
    const statuses: string[] = [];
    const result = await run(rig, {
      now: () => clock,
      sleep: async (ms) => {
        slept.push(ms);
        clock += ms;
      },
      controls: { startAt: 1_000_000 + 90_000 },
      onStatus: (r) => statuses.push(r.status),
    });
    expect(result.ok).toBe(true);
    expect(statuses).toContain("waiting-for-schedule");
    expect(slept).toEqual([30_000, 30_000, 30_000]);
  });

  it("paces itself to a bandwidth cap", async () => {
    const rig = setup(bytesOf(3000));
    const slept: number[] = [];
    await run(rig, { controls: { bytesPerSecond: 2000 }, sleep: async (ms) => void slept.push(ms) });
    // Each 1,000-byte chunk takes at least half a second at 2,000 bytes a second.
    expect(slept).toEqual([500, 500, 500]);
  });

  it("stops between chunks when the job centre pauses it, and goes on when released", async () => {
    const rig = setup(bytesOf(3000));
    const gate = new PauseGate();
    gate.request();
    let release: (() => void) | null = null;
    const started = run(rig, {
      controls: { pause: gate },
      onStatus: (r) => {
        if (r.status === "paused" && !release) release = () => gate.release();
      },
    });
    for (let i = 0; i < 50 && !release; i++) await new Promise((r) => setTimeout(r, 1));
    expect(rig.http.served).toHaveLength(0);
    (release as (() => void) | null)?.();
    expect((await started).ok).toBe(true);
    expect(rig.http.served).toHaveLength(3);
  });
});

describe("the record store in the browser", () => {
  it("keeps records between sessions", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    const store = idbDownloadStore();
    const record = { id: "x", url: "u", total: 10, etag: '"e"', resumable: true, chunkSize: 5, bytesDone: 5, status: "paused" as const, error: null, note: null, restarts: 0, startedAt: 1, updatedAt: 2 };
    await store.put(record);
    expect(await idbDownloadStore().get("x")).toEqual(record);
    expect(await store.list()).toEqual([record]);
    await store.delete("x");
    expect(await store.get("x")).toBeNull();
  });
});
