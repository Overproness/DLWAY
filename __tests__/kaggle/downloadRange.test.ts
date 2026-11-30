import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { parseByteRange } from "@/lib/kaggle/client";

const state = { signedIn: true, credential: true, limited: false };
vi.mock("@/lib/api-auth", () => ({
  requireUser: async () => (state.signedIn ? { ok: true, user: { id: "user-1" } } : { ok: false, response: new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }) }),
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: () => !state.limited }));
vi.mock("@/lib/externalCredentials/service", () => ({ loadCredentialForUse: async () => (state.credential ? { username: "tester", secret: "key" } : null) }));

const archive = Uint8Array.from({ length: 2500 }, (_, i) => (i * 13 + 5) & 255);

afterEach(() => {
  vi.unstubAllGlobals();
  state.signedIn = true;
  state.credential = true;
  state.limited = false;
});

describe("the byte range a part is asked for", () => {
  it("takes one closed range of a bounded size, and nothing else", () => {
    expect(parseByteRange("bytes=0-8388607", 16 * 1024 * 1024)).toEqual({ from: 0, to: 8388607 });
    expect(parseByteRange("bytes=100-199", 1000)).toEqual({ from: 100, to: 199 });
    for (const bad of [null, "", "bytes=0-", "bytes=-5", "bytes=0-1,5-9", "bytes=5-1", "items=0-9", "bytes=0-2000"]) expect(parseByteRange(bad, 1000)).toBeNull();
  });
});

describe("the route that serves one part of a dataset", () => {
  const call = async (headers: Record<string, string> = { range: "bytes=0-999" }, query = "ownerSlug=uciml&datasetSlug=iris") => {
    const { GET } = await import("@/app/api/studio/kaggle/datasets/download-range/route");
    return GET(new NextRequest(`http://localhost/api/studio/kaggle/datasets/download-range?${query}`, { headers }));
  };
  const upstream = (response: () => Response) => {
    const fetcher = vi.fn(async () => response());
    vi.stubGlobal("fetch", fetcher);
    return fetcher;
  };

  it("passes one part through with its place in the file, and sends Kaggle the range and the credential", async () => {
    const fetcher = upstream(() => new Response(archive.slice(0, 1000), { status: 206, headers: { "content-range": "bytes 0-999/2500", "content-length": "1000", etag: '"e1"' } }));
    const res = await call();
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 0-999/2500");
    expect(res.headers.get("etag")).toBe('"e1"');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(archive.slice(0, 1000));
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toContain("/datasets/download/uciml/iris");
    expect(init.headers.Range).toBe("bytes=0-999");
    expect(init.headers.Authorization).toMatch(/^Basic /);
  });

  it("refuses a request with no usable range, or for a name that is not a Kaggle name, before calling Kaggle", async () => {
    const fetcher = upstream(() => new Response("never"));
    expect((await call({})).status).toBe(400);
    expect((await call({ range: "bytes=0-99999999" })).status).toBe(400);
    expect((await call({ range: "bytes=0-9" }, "ownerSlug=../x&datasetSlug=iris")).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not pass on a whole archive when Kaggle ignores the range, and says so in a way the browser can read", async () => {
    upstream(() => new Response(archive, { status: 200 }));
    const res = await call();
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "range-unsupported" });
  });

  it("answers for a position past the end, a rejected credential, a missing dataset, no credential, no sign-in and too many requests", async () => {
    upstream(() => new Response("", { status: 416, headers: { "content-range": "bytes */2500" } }));
    expect((await call({ range: "bytes=5000-5999" })).status).toBe(416);
    upstream(() => new Response("no", { status: 403 }));
    expect((await call()).status).toBe(401);
    upstream(() => new Response("no", { status: 404 }));
    expect((await call()).status).toBe(404);
    state.credential = false;
    expect((await call()).status).toBe(404);
    state.credential = true;
    state.limited = true;
    const limited = await call();
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("10");
    state.limited = false;
    state.signedIn = false;
    expect((await call()).status).toBe(401);
  });
});

describe("downloading a Kaggle dataset in parts", () => {
  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    installOpfsShim();
  });
  afterEach(() => uninstallOpfsShim());

  /** The app's own two routes, as a browser sees them. */
  function app(options: { parts?: "ok" | "unsupported" | "forbidden" } = {}) {
    const calls: { url: string; range: string | null }[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const range = headers.get("range");
      calls.push({ url, range });
      expect(headers.get("authorization")).toBe("Bearer token-1");
      if (url.includes("/download-range")) {
        if (options.parts === "unsupported") return Response.json({ error: "x", code: "range-unsupported" }, { status: 422 });
        if (options.parts === "forbidden") return Response.json({ error: "Kaggle rejected these credentials, check your username and API key." }, { status: 401 });
        const m = /^bytes=(\d+)-(\d+)$/.exec(range ?? "")!;
        const from = Number(m[1]);
        const to = Math.min(Number(m[2]), archive.length - 1);
        return new Response(archive.slice(from, to + 1), { status: 206, headers: { "content-range": `bytes ${from}-${to}/${archive.length}`, etag: '"a"' } });
      }
      if (url.endsWith("/download")) return new Response(archive, { status: 200, headers: { "content-length": String(archive.length) } });
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetcher);
    return { calls };
  }
  const token = async () => "token-1";

  it("fetches the archive part by part, with no cap, and gives it back as one file", async () => {
    const { calls } = app();
    const { downloadKaggleDataset } = await import("@/lib/kaggle/downloadDataset");
    const seen: [number, number | undefined][] = [];
    const result = await downloadKaggleDataset("uciml", "iris", token, undefined, (bytes, total) => seen.push([bytes, total]));
    expect(new Uint8Array(await result.file.arrayBuffer())).toEqual(archive);
    expect(result.file.name).toBe("iris.zip");
    expect(calls.filter((c) => c.url.includes("/download-range"))).toHaveLength(1); // 2,500 bytes is one 8 MB part
    expect(seen[seen.length - 1]).toEqual([2500, 2500]);
    expect(typeof result.release).toBe("function");
    await result.release!();
  });

  it("falls back to the whole-archive route when Kaggle will not serve parts", async () => {
    const { calls } = app({ parts: "unsupported" });
    const { downloadKaggleDataset } = await import("@/lib/kaggle/downloadDataset");
    const result = await downloadKaggleDataset("uciml", "iris", token);
    expect(new Uint8Array(await result.file.arrayBuffer())).toEqual(archive);
    expect(result.release).toBeUndefined();
    expect(calls.some((c) => c.url.endsWith("/download"))).toBe(true);
  });

  it("says what the server said when a credential is rejected, instead of retrying", async () => {
    const { calls } = app({ parts: "forbidden" });
    const { downloadKaggleDataset } = await import("@/lib/kaggle/downloadDataset");
    await expect(downloadKaggleDataset("uciml", "iris", token)).rejects.toThrow("Kaggle rejected these credentials, check your username and API key.");
    expect(calls.filter((c) => c.url.includes("/download-range"))).toHaveLength(1);
  });
});
