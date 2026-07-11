import { getBlob } from "./storage";

/**
 * Single entry point for resolving a `media_ref` manifest cell back into bytes.
 * Currently every media blob is stored directly in OPFS under its own key; this
 * indirection exists so PrepFlow's imaging/audio transforms and future archive-backed
 * refs (`archive://{blobKey}#{innerPath}`) can share one resolution path.
 */
export async function resolveMediaRef(ref: string): Promise<Blob | null> {
  return getBlob(ref);
}
