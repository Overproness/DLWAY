// Opt-in: the WebGPU builds a page published with WebGPU loads, fetched from jsDelivr as a visitor's browser fetches them, held to the hashes and sizes in lib/deploy/pins.ts and
// lib/deploy/engineSizes.ts. TF.js's WebGPU back end is not installed in the Studio, so this is the only check that its pin is the file the CDN serves.
//
// Skipped unless DLWAY_LIVE_CDN=1, because it downloads about 24 MB from jsDelivr:
//   DLWAY_LIVE_CDN=1 npx vitest run __tests__/live/webgpuPins.live.test.ts

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ONNX_WEBGPU_ENGINE_BYTES, TFJS_WEBGPU_ENGINE_BYTES } from "@/lib/deploy/engineSizes";
import { ORT_BASE_URL, ORT_WEBGPU_ENGINE_FILES, ORT_WEBGPU_INTEGRITY, ORT_WEBGPU_URL, TFJS_WEBGPU_INTEGRITY, TFJS_WEBGPU_URL } from "@/lib/deploy/pins";

const ENABLED = process.env.DLWAY_LIVE_CDN === "1";
const bytesOf = async (url: string) => {
  const response = await fetch(url);
  expect(response.ok, url).toBe(true);
  // A page loads the script with crossorigin="anonymous": the CDN has to allow that.
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
  return Buffer.from(await response.arrayBuffer());
};
const sha384 = (bytes: Buffer) => `sha384-${createHash("sha384").update(bytes).digest("base64")}`;

describe.skipIf(!ENABLED)("the WebGPU builds on jsDelivr", { timeout: 180_000 }, () => {
  it("TF.js's WebGPU back end is the file the pin's hash and size name", async () => {
    const script = await bytesOf(TFJS_WEBGPU_URL);
    expect(sha384(script)).toBe(TFJS_WEBGPU_INTEGRITY);
    expect(script.length).toBe(TFJS_WEBGPU_ENGINE_BYTES);
  });

  it("ONNX Runtime's WebGPU build and its engine are the files the pins name, and add up to the size shown", async () => {
    const script = await bytesOf(ORT_WEBGPU_URL);
    expect(sha384(script)).toBe(ORT_WEBGPU_INTEGRITY);
    let total = script.length;
    for (const file of ORT_WEBGPU_ENGINE_FILES) total += (await bytesOf(ORT_BASE_URL + file)).length;
    expect(total).toBe(ONNX_WEBGPU_ENGINE_BYTES);
  });
});
