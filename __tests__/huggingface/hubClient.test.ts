import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  HfError,
  getDataset,
  groupParquetFiles,
  listParquet,
  parseRepoInput,
  searchDatasets,
  splitFromRepoPath,
} from "../../lib/huggingface/hubClient";
import { clearSignedUrlCacheForTests, registerRemoteParquet, resolveSignedUrl } from "../../lib/huggingface/remoteSource";
import { hubStylePath, remoteKey } from "../../lib/huggingface/importJob";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

type FetchCall = [string, RequestInit];

describe("parseRepoInput", () => {
  it("accepts owner/name and Hub URLs", () => {
    expect(parseRepoInput("stanfordnlp/imdb")).toBe("stanfordnlp/imdb");
    expect(parseRepoInput("https://huggingface.co/datasets/stanfordnlp/imdb/viewer/plain_text/train")).toBe("stanfordnlp/imdb");
    expect(parseRepoInput("huggingface.co/datasets/a/b")).toBe("a/b");
    expect(parseRepoInput("imdb")).toBeNull();
    expect(parseRepoInput("https://example.com/datasets/a/b")).toBeNull();
  });
});

describe("splitFromRepoPath", () => {
  it("follows the Hub's layouts", () => {
    expect(splitFromRepoPath("data/train-00000-of-00002.parquet")).toEqual({ config: "default", split: "train" });
    expect(splitFromRepoPath("plain_text/test/0000.parquet")).toEqual({ config: "plain_text", split: "test" });
    expect(splitFromRepoPath("valid.parquet")).toEqual({ config: "default", split: "validation" });
  });
});

describe("groupParquetFiles", () => {
  it("groups by config and orders splits train, validation, test", () => {
    const f = (config: string, split: string, filename: string, size: number) => ({ config, split, filename, size, url: `u/${filename}` });
    const grouped = groupParquetFiles(
      [f("default", "test", "t.parquet", 5), f("default", "train", "b-2.parquet", 10), f("default", "train", "b-1.parquet", 20), f("default", "validation", "v.parquet", 3)],
      new Map([["default/train", 1000]]),
    );
    expect(grouped[0].splits.map((s) => s.split)).toEqual(["train", "validation", "test"]);
    expect(grouped[0].splits[0]).toMatchObject({ bytes: 30, rows: 1000 });
    expect(grouped[0].splits[0].files.map((x) => x.filename)).toEqual(["b-1.parquet", "b-2.parquet"]);
  });
});

describe("requests", () => {
  it("sends the token only to Hugging Face hosts and reads the card licence", async () => {
    const fetchImpl = vi.fn(async () => json({ id: "a/b", sha: "abc123", private: true, gated: false, cardData: { license: "mit" }, tags: [] }));
    const detail = await getDataset("a/b", { token: "hf_x", fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(detail).toMatchObject({ repo: "a/b", sha: "abc123", private: true, licenseName: "mit" });
    const [, init] = fetchImpl.mock.calls[0] as unknown as FetchCall;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer hf_x");
  });

  it("reads the licence from tags in search results", async () => {
    const fetchImpl = vi.fn(async () => json([{ id: "a/b", downloads: 5, tags: ["license:apache-2.0"] }]));
    const [result] = await searchDatasets("b", { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result.licenseName).toBe("apache-2.0");
  });

  it("explains a private dataset without a token", async () => {
    const fetchImpl = vi.fn(async () => json({ error: "Unauthorized" }, 401));
    await expect(getDataset("a/b", { fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toMatchObject({ kind: "auth", message: expect.stringMatching(/private or gated/) });
  });

  it("falls back to Parquet files committed to the repo when the viewer has none", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes("datasets-server")) return json({ error: "not ready" }, 500);
      return json([
        { type: "file", path: "data/train-00000-of-00001.parquet", size: 100, lfs: { size: 4096 } },
        { type: "file", path: "README.md", size: 10 },
      ]);
    });
    const listing = await listParquet("a/b", { revision: "abc123", fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(listing.source).toBe("repo");
    const file = listing.configs[0].splits[0].files[0];
    expect(file).toMatchObject({ split: "train", size: 4096 });
    expect(file.url).toBe("https://huggingface.co/datasets/a/b/resolve/abc123/data/train-00000-of-00001.parquet");
  });

  it("doesn't fall back past an auth error", async () => {
    const fetchImpl = vi.fn(async () => json({ error: "gated" }, 403));
    await expect(listParquet("a/b", { fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toBeInstanceOf(HfError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("query in place", () => {
  beforeEach(() => clearSignedUrlCacheForTests());

  function engine(): EngineHandle & { registered: [string, string][] } {
    const registered: [string, string][] = [];
    return {
      registered,
      query: vi.fn(),
      queryArrow: vi.fn(),
      registerFile: vi.fn(),
      registerFileURL: vi.fn(async (name: string, url: string) => {
        registered.push([name, url]);
      }),
      readFile: vi.fn(),
      dropFile: vi.fn(),
      close: vi.fn(),
    } as unknown as EngineHandle & { registered: [string, string][] };
  }

  it("hands public URLs to DuckDB unchanged and reads them as one table", async () => {
    const e = engine();
    const sql = await registerRemoteParquet(e, { provider: "huggingface", key: "k", requiresToken: false, files: [{ url: "https://huggingface.co/a.parquet", size: 1, split: "train" }, { url: "https://huggingface.co/b.parquet", size: 1, split: "test" }] }, "src");
    expect(e.registered).toEqual([
      ["src-0.parquet", "https://huggingface.co/a.parquet"],
      ["src-1.parquet", "https://huggingface.co/b.parquet"],
    ]);
    expect(sql).toBe("read_parquet(['src-0.parquet', 'src-1.parquet'], union_by_name = true)");
  });

  it("resolves private files to signed links with the token, and caches them", async () => {
    const fetchImpl = vi.fn(async () => {
      const res = new Response("x", { status: 206 });
      Object.defineProperty(res, "url", { value: "https://cas-bridge.xethub.hf.co/signed?sig=1" });
      return res;
    });
    const opts = { token: "hf_x", fetchImpl: fetchImpl as unknown as typeof fetch, now: 1000 };
    expect(await resolveSignedUrl("https://huggingface.co/datasets/a/b/resolve/x/f.parquet", opts)).toBe("https://cas-bridge.xethub.hf.co/signed?sig=1");
    await resolveSignedUrl("https://huggingface.co/datasets/a/b/resolve/x/f.parquet", opts);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [, init] = fetchImpl.mock.calls[0] as unknown as FetchCall;
    expect(init.headers).toMatchObject({ Range: "bytes=0-0", Authorization: "Bearer hf_x" });
  });

  it("refuses a private dataset without a token", async () => {
    await expect(
      registerRemoteParquet(engine(), { provider: "huggingface", key: "k", requiresToken: true, files: [{ url: "https://huggingface.co/a.parquet", size: 1, split: "train" }] }, "src"),
    ).rejects.toMatchObject({ kind: "auth" });
  });
});

describe("import helpers", () => {
  it("names multi-split files the Hub's way and keys remote trees by repo, commit, config and splits", () => {
    expect(hubStylePath("train", 3)).toBe("data/train-00003.parquet");
    const files = [
      { config: "c", split: "train", url: "u", filename: "f", size: 1 },
      { config: "c", split: "test", url: "u", filename: "g", size: 1 },
    ];
    expect(remoteKey({ repo: "a/b", revision: "abc", config: "c", files })).toBe("hf:a/b@abc/c/test+train");
  });
});
