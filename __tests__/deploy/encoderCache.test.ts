// The runtime's encoder reads through transformers.js, which keeps what it downloads in the browser's Cache API. A frame the Studio sandboxes (the preview of a deployment)
// has none, and throws when `caches` is merely looked at, so a head on an encoder failed there on its first read with "Cache storage is disabled because the context is
// sandboxed". The runtime now tells the library not to use the cache where it cannot be used, and leaves it alone where it can. The library is a stand-in module that
// reports the settings it was left with.

import { afterEach, describe, expect, it } from "vitest";
import { encodeInput } from "@/lib/deploy/runtime/prep";
import type { ModelEncoderRef } from "@/lib/ml/modelArtifact";

const dataModule = (source: string) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;

/** An encoder library with the two cache switches transformers.js has, on, that writes down what they were when the encoder was made. */
const library = (id: string) =>
  dataModule(`
    // ${id}: a module is evaluated once for an address, so each test needs an address of its own.
    export const env = { useBrowserCache: true, useWasmCache: true };
    export async function pipeline() {
      globalThis.__encoderEnv = { ...env };
      return async (inputs) => ({ data: Float32Array.from(inputs.flatMap(() => [1, 0, 0])), dims: [inputs.length, 3] });
    }
    export const RawImage = { fromBlob: async (blob) => blob };
  `);

const ref = (modelId: string): ModelEncoderRef => ({ kind: "text", modelId, dtype: "q8", pooling: "mean", normalize: false, dimension: 3 });

const scope = globalThis as unknown as { caches?: unknown; __encoderEnv?: { useBrowserCache: boolean; useWasmCache: boolean } };

afterEach(() => {
  delete scope.caches;
  delete scope.__encoderEnv;
});

describe("the encoder's use of the browser's cache", () => {
  it("is switched off where looking at `caches` throws, as it does in a sandboxed frame", async () => {
    Object.defineProperty(globalThis, "caches", { configurable: true, get() { throw new DOMException("Cache storage is disabled because the context is sandboxed.", "SecurityError"); } });
    await encodeInput(ref("test/sandboxed"), "love", undefined, library("sandboxed"));
    expect(scope.__encoderEnv).toEqual({ useBrowserCache: false, useWasmCache: false });
  });

  it("is switched off where there is no Cache API at all", async () => {
    await encodeInput(ref("test/no-cache"), "love", undefined, library("no-cache"));
    expect(scope.__encoderEnv).toEqual({ useBrowserCache: false, useWasmCache: false });
  });

  it("is left as the library has it where the page can use the cache", async () => {
    Object.defineProperty(globalThis, "caches", { configurable: true, value: {}, writable: true });
    await encodeInput(ref("test/hosted"), "love", undefined, library("hosted"));
    expect(scope.__encoderEnv).toEqual({ useBrowserCache: true, useWasmCache: true });
  });

  it("does not need the library to have the switches", async () => {
    const bare = dataModule(`export async function pipeline() { return async (inputs) => ({ data: Float32Array.from(inputs.flatMap(() => [1, 0, 0])), dims: [inputs.length, 3] }); }\nexport const RawImage = { fromBlob: async (blob) => blob };`);
    const vector = await encodeInput(ref("test/bare"), "love", undefined, bare);
    expect(Array.from(vector)).toEqual([1, 0, 0]);
  });
});
