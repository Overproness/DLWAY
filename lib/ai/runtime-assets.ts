/** Build-time mirror configuration. The mirror preserves hostname/path under this base. */
export function runtimeAssetUrl(url: string): string {
  const base = process.env.NEXT_PUBLIC_STUDIO_RUNTIME_ASSET_BASE?.replace(/\/$/, "");
  if (!base) return url;
  if (!base.startsWith("/") && !base.startsWith("https://")) throw new Error("Runtime assets require a same-origin path or an HTTPS internal mirror.");
  const source = new URL(url);
  return `${base}/${source.hostname}${source.pathname}${source.search}`;
}
export function runtimeWorkerUrl(path: string): string {
  const base = process.env.NEXT_PUBLIC_STUDIO_RUNTIME_ASSET_BASE;
  return base ? `${path}?assetBase=${encodeURIComponent(base)}` : path;
}
/** Internal mirrors must include each selected model and its exact revision. No remote fallback. */
export function configureInternalModels(env: { allowRemoteModels: boolean; allowLocalModels: boolean; localModelPath: string; backends?: unknown }) {
  const modelBase = process.env.NEXT_PUBLIC_STUDIO_MODEL_BASE;
  if (modelBase) {
    if (!modelBase.startsWith("/") && !modelBase.startsWith("https://")) throw new Error("Model mirrors require a same-origin path or HTTPS.");
    env.allowRemoteModels = false; env.allowLocalModels = true; env.localModelPath = modelBase.replace(/\/$/, "") + "/";
  }
  const backend = env.backends as { onnx?: { wasm?: { wasmPaths?: string } } } | undefined;
  if (process.env.NEXT_PUBLIC_STUDIO_RUNTIME_ASSET_BASE && backend?.onnx?.wasm) backend.onnx.wasm.wasmPaths = runtimeAssetUrl("https://cdn.jsdelivr.net/npm/onnxruntime-web@1.26.0-dev.20260416-b7804b056c/dist/");
}
