// Packs: one download, many machines (M14, §3.3). A pack is a zip that holds files a browser already keeps in its Cache Storage, so another browser can have them without downloading:
// the offline Python copy (the Pyodide runtime, PyPI pages and wheels) or the encoder models transformers.js keeps. It is the same idea as the `.dlway` dataset bundle: a classic zip, safe
// paths, sizes checked before anything is unpacked, and a SHA-256 for every file that is checked again on the way in.
//
//   pack.json        what it is, and one entry per file: where the file lives in the cache (its key, a web address), how big it is, its SHA-256, the type the server gave it
//   files/<n>        the bytes of each file, named by position so a key can never make a path
//
// A pack is not trusted for being a pack. Every key must be one the kind of pack is allowed to hold (a Python pack may hold Pyodide, PyPI and PyPI's file host, and nothing else), so a file
// somebody sends cannot put a page of their own where a library of the Studio's would be. The Python cache's hash lock still applies at run time to whatever is in it.

import { z } from "zod";

export const PACK_FORMAT = "dlway-pack";
export const PACK_FORMAT_VERSION = 1;
export const PACK_MANIFEST = "pack.json";

export const PACK_KINDS = ["python", "models", "runtime"] as const;
export type PackKind = (typeof PACK_KINDS)[number];

/** The same files when a DLWAY site serves its own pinned copies of them (lib/net/ownCopies.ts): under /runtime-assets on that site. */
const OWN_COPY = (cdnPath: string): RegExp => new RegExp(`^https?:\\/\\/[^/]+\\/runtime-assets\\/cdn\\.jsdelivr\\.net\\/${cdnPath}\\/`);

/** What each kind of pack is allowed to hold, and where it is put on this device. */
export const PACK_KIND_INFO: Record<PackKind, { label: string; cacheName: string; keys: RegExp[]; describe: string }> = {
  python: {
    label: "Python",
    cacheName: "dlway-python-v1",
    // the same three places the keeping worker answers for (public/dlway-python-cache-sw.js)
    keys: [/^https:\/\/cdn\.jsdelivr\.net\/pyodide\/v0\.26\.4\/full\//, /^https:\/\/pypi\.org\/simple\//, /^https:\/\/files\.pythonhosted\.org\/packages\//, OWN_COPY("pyodide\\/v0\\.26\\.4\\/full")],
    describe: "The Pyodide runtime, the packages that come with it, and the PyPI pages and wheels a Python step has used.",
  },
  models: {
    label: "Models",
    cacheName: "transformers-cache",
    keys: [/^https:\/\/huggingface\.co\//, /^https:\/\/cdn-lfs[a-z0-9.-]*\.huggingface\.co\//, /^https:\/\/[a-z0-9-]+\.hf\.co\//, /^https:\/\/cdn\.jsdelivr\.net\/npm\/@huggingface\/transformers/, /^https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web/],
    describe: "The encoder models (weights and configuration) and the WebAssembly files that run them, as Hugging Face imports and Fine-Tune have downloaded them.",
  },
  runtime: {
    label: "Studio libraries",
    cacheName: "dlway-runtime-v1",
    // the pinned libraries the keeping worker answers for (public/dlway-python-cache-sw.js)
    keys: [/^https:\/\/cdn\.jsdelivr\.net\/npm\/@tensorflow\/tfjs(-backend-webgpu|-backend-wasm)?@4\.22\.0\/dist\//, /^https:\/\/cdn\.jsdelivr\.net\/npm\/typescript@5\.4\.5\/lib\//, /^https:\/\/cdn\.jsdelivr\.net\/npm\/monaco-editor@0\.55\.1\/min\/vs\//, OWN_COPY("npm\\/(@tensorflow\\/tfjs(-backend-webgpu|-backend-wasm)?@4\\.22\\.0\\/dist|typescript@5\\.4\\.5\\/lib|monaco-editor@0\\.55\\.1\\/min\\/vs)")],
    describe: "TensorFlow.js with its WebGPU and WebAssembly parts, the TypeScript compiler, and the code editor's files that have been used. Keeping them does not make the Studio itself open without a connection.",
  },
};

/** Limits that hold on both sides: a pack is read whole into memory, so it is kept to what a browser can hold. */
export const PACK_LIMITS = {
  /** Files in one pack. */
  files: 5000,
  /** Bytes of one file. */
  fileBytes: 1.2 * 1024 ** 3,
  /** Bytes of everything in the pack. */
  totalBytes: 1.5 * 1024 ** 3,
  /** Length of a key. */
  keyLength: 2000,
};

const sha256Text = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 is 64 lowercase hex digits");

export const packFileSchema = z.object({
  /** Where the file is in the zip: `files/<n>`. */
  path: z.string().regex(/^files\/[0-9]{1,6}$/, "a file is stored as files/<number>"),
  /** The key it is put under in the cache: a web address. */
  key: z.string().min(1).max(PACK_LIMITS.keyLength),
  size: z.number().int().nonnegative().max(PACK_LIMITS.fileBytes),
  sha256: sha256Text,
  /** What the server said the file is, kept so the page that reads it back is given the same type. */
  contentType: z.string().max(200).nullable(),
});

export const packManifestSchema = z.object({
  format: z.literal(PACK_FORMAT),
  formatVersion: z.number().int().min(1),
  kind: z.enum(PACK_KINDS),
  /** ISO 8601, UTC. */
  createdAt: z.string().max(40),
  /** What made it, for a person reading the file: not trusted for anything. */
  createdBy: z.string().max(200).optional(),
  files: z.array(packFileSchema).max(PACK_LIMITS.files),
});

export type PackFile = z.infer<typeof packFileSchema>;
export type PackManifest = z.infer<typeof packManifestSchema>;

/** Whether a kind of pack may hold a file under this key. */
export function keyAllowed(kind: PackKind, key: string): boolean {
  if (key.length === 0 || key.length > PACK_LIMITS.keyLength) return false;
  let url: URL;
  try {
    url = new URL(key);
  } catch {
    return false;
  }
  // no credentials in an address, and nothing that is not https
  if (url.protocol !== "https:" || url.username || url.password) return false;
  return PACK_KIND_INFO[kind].keys.some((pattern) => pattern.test(key));
}

export class PackError extends Error {
  constructor(message: string, readonly code: "not-a-pack" | "too-new" | "too-big" | "unsafe" | "tampered" | "wrong-kind" | "empty" | "storage") {
    super(message);
    this.name = "PackError";
  }
}

export function formatPackBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
