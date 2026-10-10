// Monaco's side of the Explorer's colour themes (lib/studio/explorerThemes.ts). Monaco keeps one theme
// for every editor on the page; the Explorer's editors and its diff view are the only ones, so they
// share whichever theme is in force.

import type { Monaco } from "@monaco-editor/react";
import { EXPLORER_THEMES, monacoThemeData } from "@/lib/studio/explorerThemes";

/** Registers every theme under its id. Cheap and safe to repeat: every editor calls it before it mounts. */
export function defineExplorerThemes(monaco: Monaco): void {
  for (const theme of EXPLORER_THEMES) monaco.editor.defineTheme(theme.id, monacoThemeData(theme));
}

let cancellationsQuieted = false;

/** An editor that closes (the split, a diff) cancels its own pending work — a highlight, a hover —
 *  and Monaco lets the cancelled promise surface as an unhandled "Canceled" rejection. That is
 *  noise, not a failure; exactly that rejection is kept out of the console. In the capture phase,
 *  so it is stopped before Next's development error overlay, which reports prevented rejections too.
 *
 *  While Monaco loads from jsDelivr its rejections come from a cross-origin script, which a page is
 *  never told about (only DevTools shows them), so this applies once Monaco is served from this
 *  origin — as trust_and_gpu_plan.md proposes. */
export function quietMonacoCancellations(): void {
  if (cancellationsQuieted || typeof window === "undefined") return;
  cancellationsQuieted = true;
  window.addEventListener(
    "unhandledrejection",
    (event) => {
      const reason = event.reason as { name?: unknown; message?: unknown } | null;
      if (!reason || reason.name !== "Canceled" || reason.message !== "Canceled") return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    { capture: true },
  );
}
