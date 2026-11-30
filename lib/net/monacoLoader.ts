// Where the code editor (Monaco) loads its files from. @monaco-editor/react's loader defaults to jsDelivr; when this site serves its own
// pinned copy (lib/net/ownCopies.ts) or an installation mirror is set (lib/ai/runtime-assets.ts), the loader is pointed there instead.
// The loader is one object for the whole page and reads its settings once, at the first editor, so every module that renders an editor
// imports this file first.

import { loader } from "@monaco-editor/react";
import { runtimeAssetUrl } from "@/lib/ai/runtime-assets";

/** The version @monaco-editor/loader defaults to, which lib/net/ownCopies.json pins too. */
export const MONACO_VS_CDN = "https://cdn.jsdelivr.net/npm/monaco-editor@0.55.1/min/vs";

/** An absolute address: Monaco builds its worker scripts from this path, and a path without an origin would not resolve inside them. */
export function monacoVsPath(origin: string): string | null {
  const vs = runtimeAssetUrl(MONACO_VS_CDN);
  if (vs === MONACO_VS_CDN) return null;
  return vs.startsWith("/") ? `${origin}${vs}` : vs;
}

if (typeof window !== "undefined") {
  const vs = monacoVsPath(window.location.origin);
  if (vs) loader.config({ paths: { vs } });
}
