// Lists what the in-browser model (public/webllm-worker.js) fetches, with each file's SHA-256, as a manifest for scripts/mirror-runtime-assets.mjs --manifest.
// Run it where the internet is reachable and review the result; the checksums of large files are Hugging Face's own, small files are downloaded to compute theirs.
// Usage: node scripts/webllm-manifest.mjs [model id] > webllm-manifest.json

import { createHash } from "node:crypto";

const LIBRARY = "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.79/lib/index.js";
const model = process.argv[2] ?? "Qwen2.5-1.5B-Instruct-q4f16_1-MLC";
const WASM = {
  "Qwen2.5-1.5B-Instruct-q4f16_1-MLC": "https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_48/Qwen2-1.5B-Instruct-q4f16_1-ctx4k_cs1k-webgpu.wasm",
}[model];
if (!WASM) {
  console.error(`No compiled model is listed here for ${model}. Take its model_lib from WebLLM's prebuiltAppConfig and add it.`);
  process.exit(1);
}

async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(600_000) });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}
const sha256 = async (url) => createHash("sha256").update(await get(url)).digest("hex");

const repo = `mlc-ai/${model}`;
const tree = JSON.parse(new TextDecoder().decode(await get(`https://huggingface.co/api/models/${repo}/tree/main`)));
const entries = [];
for (const file of tree) {
  if (file.type !== "file" || file.path.startsWith(".") || file.path.endsWith(".md")) continue;
  const url = `https://huggingface.co/${repo}/resolve/main/${file.path}`;
  entries.push({ url, sha256: file.lfs?.oid ?? (await sha256(url)) });
}
entries.push({ url: LIBRARY, sha256: await sha256(LIBRARY) });
entries.push({ url: WASM, sha256: await sha256(WASM) });
console.log(JSON.stringify(entries, null, 2));
