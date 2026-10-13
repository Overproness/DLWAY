// The runtime a bundle carries: the files scripts/build-deploy-runtime.mjs wrote to public/deploy-runtime/. The Studio reads
// them from its own origin (never a CDN), and a test reads them from disk through the same function.

import { contentTypeOf, type BundleFile } from "./files";
import { RUNTIME_PATH } from "../targets/webApp";

export interface RuntimeFiles {
  /** Which build this is: a hash of the runtime's source. */
  version: string;
  /** The files, with their path inside a bundle (`runtime/dlway-runtime.js`). */
  files: BundleFile[];
}

/** Reads a file at an address under /deploy-runtime/. Fetch in the Studio; the file system in a test. */
export type ReadRuntimeFile = (path: string) => Promise<Uint8Array>;

interface LatestJson {
  version: string;
  files: { path: string; size: number; hash: string }[];
}

export const RUNTIME_BASE_PATH = "/deploy-runtime";

export function fetchRuntimeReader(fetchFn: typeof fetch = (...args) => fetch(...args), base = RUNTIME_BASE_PATH): ReadRuntimeFile {
  return async (path) => {
    const response = await fetchFn(`${base}/${path}`);
    if (!response.ok) throw new Error(`Could not load the DLWAY runtime (${path}: ${response.status}).`);
    return new Uint8Array(await response.arrayBuffer());
  };
}

/** The runtime's files, ready to go into a bundle. */
export async function loadRuntimeFiles(read: ReadRuntimeFile = fetchRuntimeReader()): Promise<RuntimeFiles> {
  const latest = JSON.parse(new TextDecoder().decode(await read("latest.json"))) as LatestJson;
  const files = await Promise.all(
    latest.files.map(async (file): Promise<BundleFile> => ({ path: `runtime/${file.path}`, bytes: await read(`${latest.version}/${file.path}`), contentType: contentTypeOf(file.path) })),
  );
  if (!files.some((f) => f.path === RUNTIME_PATH)) throw new Error("The DLWAY runtime is incomplete: dlway-runtime.js is missing.");
  return { version: latest.version, files };
}
