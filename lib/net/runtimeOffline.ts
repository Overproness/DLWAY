// Keeping the Studio's own libraries for slow or missing internet (M14): TensorFlow.js (and its WebGPU and WebAssembly parts), the TypeScript compiler the runner uses, and the code
// editor's files. They come from a CDN; once kept, the same worker that serves a kept Python (public/dlway-python-cache-sw.js) answers for them from this device, and they can be
// exported as a pack for other computers (lib/net/packs). Keeping them does not make the Studio itself work offline: its pages still come from its server.

import { RUNTIME_CACHE, serveKeptPython, pythonOfflineSupported } from "@/lib/pipelines/code/pythonOffline";
import { ownCopyPath } from "@/lib/net/ownCopies";

export { RUNTIME_CACHE };

const TFJS = "4.22.0";
const NPM = "https://cdn.jsdelivr.net/npm/";

/** The files fetched when someone asks to keep the libraries. The code editor's files are many and are kept as it uses them. */
export const RUNTIME_FILES: string[] = [
  `${NPM}@tensorflow/tfjs@${TFJS}/dist/tf.min.js`,
  `${NPM}@tensorflow/tfjs-backend-webgpu@${TFJS}/dist/tf-backend-webgpu.min.js`,
  `${NPM}@tensorflow/tfjs-backend-wasm@${TFJS}/dist/tf-backend-wasm.min.js`,
  `${NPM}@tensorflow/tfjs-backend-wasm@${TFJS}/dist/tfjs-backend-wasm.wasm`,
  `${NPM}@tensorflow/tfjs-backend-wasm@${TFJS}/dist/tfjs-backend-wasm-simd.wasm`,
  `${NPM}@tensorflow/tfjs-backend-wasm@${TFJS}/dist/tfjs-backend-wasm-threaded-simd.wasm`,
  `${NPM}typescript@5.4.5/lib/typescript.js`,
];

/** Turns keeping on (the cache's existence is the switch the worker reads), then fetches what is not kept yet. */
export async function keepRuntime(onProgress?: (done: number, total: number) => void): Promise<{ added: number; kept: number }> {
  // a Studio built with its own mirror (lib/ai/runtime-assets.ts) never asks the CDN, so there is nothing to keep
  if (process.env.NEXT_PUBLIC_STUDIO_RUNTIME_ASSET_BASE) throw new Error("This Studio already loads these libraries from its own server.");
  if (!pythonOfflineSupported()) throw new Error("This browser can't keep an offline copy (it needs service workers, which only work on a secure page).");
  const cache = await caches.open(RUNTIME_CACHE);
  await serveKeptPython();
  let added = 0;
  for (const [index, cdnUrl] of RUNTIME_FILES.entries()) {
    // When this site serves its own copy, that copy is the one the Studio asks for, so it is the one to keep.
    const own = ownCopyPath(cdnUrl);
    const url = own ? new URL(own, window.location.origin).href : cdnUrl;
    if (!(await cache.match(url))) {
      const response = await fetch(url, { mode: "cors", credentials: "omit" });
      if (!response.ok) throw new Error(`Could not download ${cdnUrl.slice(NPM.length)} (${response.status}).`);
      await cache.put(url, response);
      added++;
    }
    onProgress?.(index + 1, RUNTIME_FILES.length);
  }
  return { added, kept: (await cache.keys()).length };
}

/** Stops keeping the libraries. The worker stays: a kept Python may need it, and with nothing kept it passes every library request through. */
export async function removeRuntime(): Promise<void> {
  if (typeof caches !== "undefined") await caches.delete(RUNTIME_CACHE);
}
