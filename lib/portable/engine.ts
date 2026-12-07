// Whether this app's Train button runs a portable design on PyTorch (plan 19 L, D4). The website never does: its Train is TF.js in the page, which has no layer for
// some of the portable format's layers (Mish, GroupNorm, a TransformerEncoder, …). The desktop app overrides this file (src/studio/desktop/overrides/lib/portable/engine.ts)
// with its engine choice, so the Model Builder there builds those layers, and says in the browser that it cannot.

/** True when Train trains on PyTorch right now. */
export function trainsOnPyTorch(): boolean {
  return false;
}

/** Calls `listener` when the answer to `trainsOnPyTorch` may have changed. Returns the way to stop. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function onTrainsOnPyTorchChange(listener: () => void): () => void {
  return () => {};
}
