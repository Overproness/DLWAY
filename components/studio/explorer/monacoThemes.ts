// The editor's colours, made from the Studio's own: the near-black (or white) surface the other
// modules sit on, violet for keywords and the cursor, magenta for types, the success green for
// strings and the warning amber for numbers. Monaco keeps one theme for every editor on the page;
// the Explorer's editors and its diff view are the only ones, so they share these.
//
// A theme an extension provides still wins over these (see getActiveEditorTheme).

import type { Monaco } from "@monaco-editor/react";

export const DLWAY_DARK = "dlway-dark";
export const DLWAY_LIGHT = "dlway-light";

/** Registers both themes. Cheap and safe to repeat: every editor calls it before it mounts. */
export function defineDlwayThemes(monaco: Monaco): void {
  monaco.editor.defineTheme(DLWAY_DARK, {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "6E6E7C", fontStyle: "italic" },
      { token: "keyword", foreground: "A897FC" },
      { token: "storage", foreground: "A897FC" },
      { token: "string", foreground: "7DD3AE" },
      { token: "string.escape", foreground: "A8E6CB" },
      { token: "number", foreground: "F2BE63" },
      { token: "regexp", foreground: "F29EB5" },
      { token: "type", foreground: "E8A3F6" },
      { token: "type.identifier", foreground: "E8A3F6" },
      { token: "delimiter", foreground: "9A9AA8" },
      { token: "operator", foreground: "B9B9C6" },
      { token: "tag", foreground: "A897FC" },
      { token: "attribute.name", foreground: "E8A3F6" },
      { token: "attribute.value", foreground: "7DD3AE" },
      { token: "key", foreground: "C9BEFD" },
      { token: "string.key.json", foreground: "C9BEFD" },
      { token: "string.value.json", foreground: "7DD3AE" },
    ],
    colors: {
      "editor.background": "#0B0B0F",
      "editor.foreground": "#E6E6EC",
      "editorLineNumber.foreground": "#4C4C58",
      "editorLineNumber.activeForeground": "#B7ABFB",
      "editor.lineHighlightBackground": "#15151B",
      "editor.lineHighlightBorder": "#00000000",
      "editor.selectionBackground": "#886CF94D",
      "editor.inactiveSelectionBackground": "#886CF926",
      "editor.selectionHighlightBackground": "#886CF91F",
      "editor.wordHighlightBackground": "#886CF91A",
      "editor.findMatchBackground": "#E272F359",
      "editor.findMatchHighlightBackground": "#E272F326",
      "editorCursor.foreground": "#A897FC",
      "editorWhitespace.foreground": "#2A2A33",
      "editorIndentGuide.background1": "#1E1E26",
      "editorIndentGuide.activeBackground1": "#3A3A48",
      "editorBracketMatch.background": "#886CF91F",
      "editorBracketMatch.border": "#886CF980",
      "editorGutter.background": "#0B0B0F",
      "editorOverviewRuler.border": "#00000000",
      "minimap.background": "#0B0B0F",
      "scrollbarSlider.background": "#8A8A9A26",
      "scrollbarSlider.hoverBackground": "#886CF959",
      "scrollbarSlider.activeBackground": "#886CF980",
      "editorWidget.background": "#121217",
      "editorWidget.border": "#24242C",
      "editorSuggestWidget.background": "#121217",
      "editorSuggestWidget.border": "#24242C",
      "editorSuggestWidget.selectedBackground": "#886CF933",
      "editorHoverWidget.background": "#121217",
      "editorHoverWidget.border": "#24242C",
      "input.background": "#0B0B0F",
      "input.border": "#24242C",
      "focusBorder": "#886CF980",
      "diffEditor.insertedTextBackground": "#4FD1A522",
      "diffEditor.removedTextBackground": "#F2667A26",
      "diffEditor.insertedLineBackground": "#4FD1A512",
      "diffEditor.removedLineBackground": "#F2667A14",
    },
  });

  monaco.editor.defineTheme(DLWAY_LIGHT, {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "8A8A97", fontStyle: "italic" },
      { token: "keyword", foreground: "5A37E6" },
      { token: "storage", foreground: "5A37E6" },
      { token: "string", foreground: "0F7F58" },
      { token: "string.escape", foreground: "0B6646" },
      { token: "number", foreground: "B45309" },
      { token: "regexp", foreground: "BE185D" },
      { token: "type", foreground: "A21CAF" },
      { token: "type.identifier", foreground: "A21CAF" },
      { token: "delimiter", foreground: "6B6B78" },
      { token: "operator", foreground: "52525E" },
      { token: "tag", foreground: "5A37E6" },
      { token: "attribute.name", foreground: "A21CAF" },
      { token: "attribute.value", foreground: "0F7F58" },
      { token: "key", foreground: "4527C4" },
      { token: "string.key.json", foreground: "4527C4" },
      { token: "string.value.json", foreground: "0F7F58" },
    ],
    colors: {
      "editor.background": "#FFFFFF",
      "editor.foreground": "#1C1C24",
      "editorLineNumber.foreground": "#B4B4BE",
      "editorLineNumber.activeForeground": "#5A37E6",
      "editor.lineHighlightBackground": "#F6F5FB",
      "editor.lineHighlightBorder": "#00000000",
      "editor.selectionBackground": "#5A37E62E",
      "editor.inactiveSelectionBackground": "#5A37E617",
      "editor.selectionHighlightBackground": "#5A37E614",
      "editor.wordHighlightBackground": "#5A37E612",
      "editor.findMatchBackground": "#C32FDA40",
      "editor.findMatchHighlightBackground": "#C32FDA1F",
      "editorCursor.foreground": "#5A37E6",
      "editorWhitespace.foreground": "#DADAE2",
      "editorIndentGuide.background1": "#EDEDF2",
      "editorIndentGuide.activeBackground1": "#C9C9D4",
      "editorBracketMatch.background": "#5A37E614",
      "editorBracketMatch.border": "#5A37E666",
      "editorGutter.background": "#FFFFFF",
      "editorOverviewRuler.border": "#00000000",
      "minimap.background": "#FFFFFF",
      "scrollbarSlider.background": "#6B6B7826",
      "scrollbarSlider.hoverBackground": "#5A37E64D",
      "scrollbarSlider.activeBackground": "#5A37E673",
      "editorWidget.background": "#FFFFFF",
      "editorWidget.border": "#E4E4EA",
      "editorSuggestWidget.background": "#FFFFFF",
      "editorSuggestWidget.border": "#E4E4EA",
      "editorSuggestWidget.selectedBackground": "#5A37E61F",
      "editorHoverWidget.background": "#FFFFFF",
      "editorHoverWidget.border": "#E4E4EA",
      "input.background": "#FFFFFF",
      "input.border": "#E4E4EA",
      "focusBorder": "#5A37E666",
      "diffEditor.insertedTextBackground": "#0F7F5824",
      "diffEditor.removedTextBackground": "#DC262624",
      "diffEditor.insertedLineBackground": "#0F7F5812",
      "diffEditor.removedLineBackground": "#DC262612",
    },
  });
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

/** The theme for the app's light or dark mode, unless an extension chose one. */
export function editorThemeFor(resolvedTheme: string | undefined, extensionTheme: string | null): string {
  return extensionTheme ?? (resolvedTheme === "dark" ? DLWAY_DARK : DLWAY_LIGHT);
}
