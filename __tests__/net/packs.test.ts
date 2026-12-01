// Packs (M14 §3.3): the offline Python copy and the encoder models as a zip with a hash for every file, exported on one browser and imported on another with no network. What is checked:
// the round trip, that the Python hash lock is satisfied by an imported copy, and that a tampered, mislabelled, oversized or hostile pack changes nothing.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { unzipSync, zipSync } from "fflate";
import { PACK_KINDS, PACK_LIMITS, PackError, keyAllowed, packManifestSchema, sha256Hex, type PackManifest } from "@/lib/net/packs/format";
import { exportPack, packContents } from "@/lib/net/packs/exportPack";
import { importPack, readPack, type WritableCache, type WritableCacheStorage } from "@/lib/net/packs/importPack";
import { lockPythonCopy, verifyPythonLock } from "@/lib/pipelines/code/pythonLock";
import { RUNTIME_FILES } from "@/lib/net/runtimeOffline";

/** A Cache Storage that lives in memory. */
function fakeStorage(): WritableCacheStorage & { caches: Map<string, Map<string, { bytes: Uint8Array; type: string | null }>>; writes: number } {
  const caches = new Map<string, Map<string, { bytes: Uint8Array; type: string | null }>>();
  const state = { caches, writes: 0 };
  const cacheOf = (name: string): WritableCache => {
    const store = caches.get(name) ?? new Map();
    caches.set(name, store);
    return {
      async put(request, response) {
        state.writes++;
        store.set(request, { bytes: new Uint8Array(await response.arrayBuffer()), type: response.headers.get("content-type") });
      },
      async keys() {
        return [...store.keys()].map((url) => ({ url }));
      },
      async match(request: string | { url: string }) {
        const hit = store.get(typeof request === "string" ? request : request.url);
        return hit ? new Response(hit.bytes as unknown as BodyInit, { headers: hit.type ? { "content-type": hit.type } : undefined }) : undefined;
      },
      async delete(request) {
        return store.delete(request);
      },
    };
  };
  return Object.assign(state, {
    async has(name: string) {
      return caches.has(name);
    },
    async open(name: string) {
      return cacheOf(name);
    },
    get writes() {
      return state.writes;
    },
  }) as never;
}

const bytesOf = (text: string) => new TextEncoder().encode(text);
const PY = {
  runtime: "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.asm.wasm",
  index: "https://pypi.org/simple/pandas/?__accept=application%2Fvnd.pypi.simple.v1%2Bjson",
  wheel: "https://files.pythonhosted.org/packages/ab/cd/pandas-2.2.0-py3-none-any.whl",
};

async function pythonStorage() {
  const storage = fakeStorage();
  const cache = await storage.open("dlway-python-v1");
  await cache.put(PY.runtime, new Response(bytesOf("\0asm-runtime-bytes"), { headers: { "content-type": "application/wasm" } }));
  await cache.put(PY.index, new Response(bytesOf('{"files":[]}'), { headers: { "content-type": "application/vnd.pypi.simple.v1+json" } }));
  await cache.put(PY.wheel, new Response(bytesOf("PK-wheel-bytes-".repeat(200))));
  return storage;
}

const NOW = new Date("2026-11-26T10:00:00.000Z");

/** The zip with something changed: its entries, edited by `change`, zipped again. */
function rewrite(zip: Uint8Array, change: (entries: Record<string, Uint8Array>) => void): Uint8Array {
  const entries = unzipSync(zip);
  change(entries);
  return zipSync(entries);
}
const manifestOf = (zip: Uint8Array): PackManifest => JSON.parse(new TextDecoder().decode(unzipSync(zip)["pack.json"]));
const withManifest = (zip: Uint8Array, change: (m: PackManifest) => void) =>
  rewrite(zip, (entries) => {
    const manifest = manifestOf(zip);
    change(manifest);
    entries["pack.json"] = bytesOf(JSON.stringify(manifest));
  });

describe("which keys a pack may hold", () => {
  it("lets a Python pack hold Pyodide's files, PyPI's pages and PyPI's file host, and nothing else", () => {
    for (const key of Object.values(PY)) expect(keyAllowed("python", key)).toBe(true);
    for (const key of [
      "http://pypi.org/simple/pandas/", // not https
      "https://pypi.org.evil.example/simple/pandas/",
      "https://user:pass@pypi.org/simple/pandas/",
      "https://cdn.jsdelivr.net/pyodide/v0.25.0/full/pyodide.asm.wasm", // another version than the keeping worker answers for
      "https://example.com/app.js",
      "not a url",
      "",
      "https://huggingface.co/bert/resolve/main/model.onnx",
    ])
      expect(keyAllowed("python", key), key).toBe(false);
  });

  it("lets a models pack hold Hugging Face files and the runtime that reads them, and not a Python wheel", () => {
    expect(keyAllowed("models", "https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/onnx/model_quantized.onnx")).toBe(true);
    expect(keyAllowed("models", "https://cdn-lfs.huggingface.co/repos/ab/cd/abc")).toBe(true);
    expect(keyAllowed("models", "https://huggingface.co.evil.example/x")).toBe(false);
    expect(keyAllowed("models", PY.wheel)).toBe(false);
  });
});

describe("the Studio's libraries as a pack", () => {
  const TF = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js";
  const MONACO = "https://cdn.jsdelivr.net/npm/monaco-editor@0.55.1/min/vs/editor/editor.main.js";

  it("holds the pinned libraries only, and every file the keeping downloads", () => {
    for (const key of [TF, MONACO, ...RUNTIME_FILES]) expect(keyAllowed("runtime", key), key).toBe(true);
    for (const key of [PY.wheel, PY.runtime, "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.21.0/dist/tf.min.js", "https://cdn.jsdelivr.net/npm/lodash@4.17.21/lodash.min.js", "https://cdn.jsdelivr.net.evil.example/npm/typescript@5.4.5/lib/typescript.js"]) expect(keyAllowed("runtime", key), key).toBe(false);
  });

  it("round-trips them", async () => {
    const source = fakeStorage();
    const cache = await source.open("dlway-runtime-v1");
    await cache.put(TF, new Response(bytesOf("tf-bytes"), { headers: { "content-type": "application/javascript" } }));
    await cache.put(MONACO, new Response(bytesOf("monaco-bytes"), { headers: { "content-type": "application/javascript" } }));
    const zip = await exportPack("runtime", { storage: source, now: NOW });
    const target = fakeStorage();
    const result = await importPack(zip, { storage: target });
    expect(result).toMatchObject({ kind: "runtime", files: 2 });
    expect([...target.caches.get("dlway-runtime-v1")!.keys()].sort()).toEqual([TF, MONACO].sort());
  });
});

describe("export and import", () => {
  it("round-trips the Python copy: the same keys, the same bytes, the same types, on another browser", async () => {
    const source = await pythonStorage();
    const zip = await exportPack("python", { storage: source, now: NOW, createdBy: "test" });
    const manifest = manifestOf(zip);
    expect(manifest).toMatchObject({ format: "dlway-pack", formatVersion: 1, kind: "python", createdAt: NOW.toISOString() });
    expect(manifest.files.map((f) => f.key).sort()).toEqual(Object.values(PY).sort());
    expect(manifest.files.every((f) => /^files\/\d+$/.test(f.path))).toBe(true);
    expect(packManifestSchema.safeParse(manifest).success).toBe(true);

    const target = fakeStorage();
    const result = await importPack(zip, { storage: target, expectKind: "python" });
    expect(result).toEqual({ kind: "python", files: 3, bytes: manifest.files.reduce((s, f) => s + f.size, 0), unchanged: 0 });
    const copy = target.caches.get("dlway-python-v1")!;
    const original = source.caches.get("dlway-python-v1")!;
    expect([...copy.keys()].sort()).toEqual([...original.keys()].sort());
    for (const [key, value] of original) {
      expect(Buffer.from(copy.get(key)!.bytes).equals(Buffer.from(value.bytes))).toBe(true);
      expect(copy.get(key)!.type).toBe(value.type);
    }
    // importing it again changes nothing
    const again = await importPack(zip, { storage: target });
    expect(again.unchanged).toBe(3);
  });

  describe("the Python hash lock, which a run is checked against", () => {
    const realCaches = (globalThis as { caches?: unknown }).caches;
    afterEach(() => {
      (globalThis as { caches?: unknown }).caches = realCaches;
    });

    it("is satisfied by an imported copy: the lock made from one browser verifies on the other", async () => {
      const source = await pythonStorage();
      (globalThis as { caches?: unknown }).caches = source;
      const locked = await lockPythonCopy();
      expect(locked.ok).toBe(true);
      const zip = await exportPack("python", { storage: source, now: NOW });

      const target = fakeStorage();
      await importPack(zip, { storage: target });
      (globalThis as { caches?: unknown }).caches = target;
      const lock = locked.ok ? locked.lock : {};
      expect(await verifyPythonLock(lock)).toEqual({ ok: true, files: 3 });
      // and a lock made from the imported copy is the same lock
      const remade = await lockPythonCopy();
      expect(remade.ok && remade.lock).toEqual(lock);
    });
  });

  it("says what a browser holds for a pack, leaves out what a pack may not hold, and refuses to export nothing", async () => {
    const empty = fakeStorage();
    expect(await packContents("python", empty)).toEqual({ kind: "python", files: 0, bytes: 0, skipped: 0 });
    await expect(exportPack("python", { storage: empty })).rejects.toMatchObject({ code: "empty" });

    const source = await pythonStorage();
    const cache = await source.open("dlway-python-v1");
    await cache.put("https://example.com/not-ours.js", new Response("x"));
    const contents = await packContents("python", source);
    expect(contents.files).toBe(3);
    expect(contents.skipped).toBe(1);
    expect(contents.bytes).toBeGreaterThan(3000);
    const zip = await exportPack("python", { storage: source, now: NOW });
    expect(manifestOf(zip).files.map((f) => f.key)).not.toContain("https://example.com/not-ours.js");
  });

  it("makes the same bytes for the same cache and time", async () => {
    const a = await exportPack("python", { storage: await pythonStorage(), now: NOW });
    const b = await exportPack("python", { storage: await pythonStorage(), now: NOW });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
});

describe("a pack that is not what it says changes nothing", () => {
  const rejects = async (zip: Uint8Array, code: PackError["code"], pattern: RegExp, options: { expectKind?: "python" | "models" } = {}) => {
    const target = fakeStorage();
    const error = await importPack(zip, { storage: target, ...options }).then(() => null, (e) => e as PackError);
    expect(error, "it should have been refused").toBeInstanceOf(PackError);
    expect(error!.code).toBe(code);
    expect(error!.message).toMatch(pattern);
    expect(target.writes, "nothing is written").toBe(0);
    expect(target.caches.size).toBe(0);
  };

  it("refuses a file whose bytes changed (the hash is checked), and one cut short", async () => {
    const zip = await exportPack("python", { storage: await pythonStorage(), now: NOW });
    const flipped = rewrite(zip, (entries) => {
      const wheel = manifestOf(zip).files.find((f) => f.key === PY.wheel)!;
      const copy = new Uint8Array(entries[wheel.path]);
      copy[10] ^= 0xff;
      entries[wheel.path] = copy;
    });
    await rejects(flipped, "tampered", /SHA-256 does not match/);
    const short = rewrite(zip, (entries) => {
      const wheel = manifestOf(zip).files.find((f) => f.key === PY.wheel)!;
      entries[wheel.path] = entries[wheel.path].slice(0, 100);
    });
    await rejects(short, "tampered", /cut short or changed/);
    const missing = rewrite(zip, (entries) => delete entries[manifestOf(zip).files[0].path]);
    await rejects(missing, "tampered", /does not contain it/);
  });

  it("refuses a key the kind of pack may not hold, even with a correct hash, and a key listed twice", async () => {
    const zip = await exportPack("python", { storage: await pythonStorage(), now: NOW });
    const hostile = withManifest(zip, (m) => {
      m.files[0].key = "https://evil.example/pyodide.asm.js";
    });
    await rejects(hostile, "unsafe", /may not hold/);
    const twice = withManifest(zip, (m) => {
      m.files[1].key = m.files[0].key;
    });
    await rejects(twice, "unsafe", /twice/);
    const http = withManifest(zip, (m) => {
      m.files[0].key = "http://pypi.org/simple/pandas/";
    });
    await rejects(http, "unsafe", /may not hold/);
  });

  it("refuses a pack of the wrong kind when one is expected, and one the manifest does not describe properly", async () => {
    const zip = await exportPack("python", { storage: await pythonStorage(), now: NOW });
    await rejects(zip, "wrong-kind", /Python pack, not a Models pack/, { expectKind: "models" });
    await rejects(withManifest(zip, (m) => ((m.files[0] as { sha256: string }).sha256 = "XYZ")), "not-a-pack", /pack.json is not valid/);
    await rejects(withManifest(zip, (m) => ((m.files[0] as { path: string }).path = "../../evil")), "not-a-pack", /pack.json is not valid/);
    await rejects(withManifest(zip, (m) => ((m as unknown as { kind: string }).kind = "everything")), "not-a-pack", /pack.json is not valid/);
  });

  it("refuses what is not a pack: a text file, a zip without a manifest, another format, a newer one", async () => {
    await rejects(bytesOf("hello"), "not-a-pack", /not a zip/);
    await rejects(zipSync({ "readme.txt": bytesOf("hi") }), "not-a-pack", /no pack.json/);
    await rejects(zipSync({ "pack.json": bytesOf("{") }), "not-a-pack", /not valid JSON/);
    await rejects(zipSync({ "pack.json": bytesOf(JSON.stringify({ format: "dlway-bundle" })) }), "not-a-pack", /not a DLWAY pack/);
    const zip = await exportPack("python", { storage: await pythonStorage(), now: NOW });
    await rejects(withManifest(zip, (m) => ((m as { formatVersion: number }).formatVersion = 2)), "too-new", /newer version/);
  });

  it("refuses a pack that declares more than a pack may hold before it unpacks anything", async () => {
    const zip = await exportPack("python", { storage: await pythonStorage(), now: NOW });
    const keep = PACK_LIMITS.fileBytes;
    (PACK_LIMITS as { fileBytes: number }).fileBytes = 1000;
    try {
      await rejects(zip, "too-big", /more than a pack holds in one file/);
    } finally {
      (PACK_LIMITS as { fileBytes: number }).fileBytes = keep;
    }
    const keepTotal = PACK_LIMITS.totalBytes;
    (PACK_LIMITS as { totalBytes: number }).totalBytes = 100;
    try {
      await rejects(zip, "too-big", /unpacks to more than/);
    } finally {
      (PACK_LIMITS as { totalBytes: number }).totalBytes = keepTotal;
    }
  });

  it("reads a good pack and hands back the checked files", async () => {
    const zip = await exportPack("python", { storage: await pythonStorage(), now: NOW });
    const read = await readPack(zip);
    expect(read.files.size).toBe(3);
    const wheel = read.files.get(PY.wheel)!;
    expect(await sha256Hex(wheel.bytes)).toBe(manifestOf(zip).files.find((f) => f.key === PY.wheel)!.sha256);
    expect(PACK_KINDS).toEqual(["python", "models", "runtime"]);
  });
});
