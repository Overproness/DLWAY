// The downloaded-encoder inventory: cached files grouped by Hugging Face repository, sized, and deleted a repository at a time.

import { describe, it, expect } from "vitest";
import { deleteEncoderCache, ENCODER_CACHE_NAME, groupOfUrl, listEncoderCache, type CacheStorageLike } from "../../../lib/storage/cacheStorage";

/** A stand-in for the browser's Cache Storage holding the given url → body. `withLength` sets Content-Length on a response. */
function fakeStorage(files: Record<string, { body: string; withLength?: boolean }>, name = ENCODER_CACHE_NAME) {
  const map = new Map(Object.entries(files));
  const cache = {
    keys: async () => [...map.keys()].map((url) => ({ url })),
    match: async (url: string) => {
      const file = map.get(url);
      return file ? new Response(file.body, file.withLength ? { headers: { "content-length": String(file.body.length) } } : undefined) : undefined;
    },
    delete: async (url: string) => map.delete(url),
  };
  const storage: CacheStorageLike = { has: async (n) => n === name, open: async () => cache };
  return { storage, map };
}

const base = "https://huggingface.co";

describe("groupOfUrl", () => {
  it("names the repository a model file belongs to, with or without an owner, and the runtime's files as 'runtime'", () => {
    expect(groupOfUrl(`${base}/Xenova/all-MiniLM-L6-v2/resolve/main/onnx/model_quantized.onnx`)).toEqual({ id: "Xenova/all-MiniLM-L6-v2", kind: "model" });
    expect(groupOfUrl(`${base}/gpt2/resolve/main/config.json`)).toEqual({ id: "gpt2", kind: "model" });
    expect(groupOfUrl("https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort-wasm-simd-threaded.wasm")).toEqual({ id: "runtime", kind: "runtime" });
  });
});

describe("listEncoderCache", () => {
  it("groups files by repository, adds up their sizes, and lists the largest first", async () => {
    const { storage } = fakeStorage({
      [`${base}/Xenova/small/resolve/main/config.json`]: { body: "x".repeat(10), withLength: true },
      [`${base}/Xenova/small/resolve/main/onnx/model.onnx`]: { body: "y".repeat(100) }, // no Content-Length: measured from the body
      [`${base}/Xenova/big/resolve/main/onnx/model.onnx`]: { body: "z".repeat(500), withLength: true },
      "https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/ort.wasm": { body: "w".repeat(40), withLength: true },
    });
    const groups = await listEncoderCache(storage);
    expect(groups.map((g) => [g.id, g.kind, g.files, g.bytes])).toEqual([
      ["Xenova/big", "model", 1, 500],
      ["Xenova/small", "model", 2, 110],
      ["runtime", "runtime", 1, 40],
    ]);
  });

  it("is empty when nothing was downloaded, or this browser has no Cache Storage, or it cannot be opened", async () => {
    expect(await listEncoderCache(fakeStorage({}, "something-else").storage)).toEqual([]);
    expect(await listEncoderCache(null)).toEqual([]);
    const broken: CacheStorageLike = { has: async () => true, open: async () => { throw new DOMException("denied", "SecurityError"); } };
    expect(await listEncoderCache(broken)).toEqual([]);
  });
});

describe("deleteEncoderCache", () => {
  it("deletes one repository's files, reports exactly what they held, and leaves the others", async () => {
    const { storage, map } = fakeStorage({
      [`${base}/Xenova/small/resolve/main/config.json`]: { body: "x".repeat(10), withLength: true },
      [`${base}/Xenova/small/resolve/main/onnx/model.onnx`]: { body: "y".repeat(100) },
      [`${base}/Xenova/big/resolve/main/onnx/model.onnx`]: { body: "z".repeat(500), withLength: true },
    });
    const [big, small] = await listEncoderCache(storage);
    expect(await deleteEncoderCache(small, storage)).toBe(110);
    expect([...map.keys()]).toEqual([`${base}/Xenova/big/resolve/main/onnx/model.onnx`]);
    expect((await listEncoderCache(storage)).map((g) => g.id)).toEqual([big.id]);
  });

  it("does nothing without a Cache Storage", async () => {
    expect(await deleteEncoderCache({ id: "x", kind: "model", files: 1, bytes: 1, urls: ["u"] }, null)).toBe(0);
  });
});
