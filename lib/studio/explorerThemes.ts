// The Explorer's colour themes. A theme is one palette: the workbench around the editor (panels,
// tabs, the dock, Copilot) takes its `ui` colours as the Studio's design tokens, set on the
// Explorer's root, and the editor takes a Monaco theme built from the same `ui` and `syntax`
// colours — so the code and what surrounds it always belong together, as in VS Code.
//
// The two DLWAY themes are the Studio's own look: their tokens are the stylesheet's (app/globals.css)
// and their editor colours are hand-made (`monaco`). "Match Studio" — the default — is whichever of
// the two the Studio's light or dark mode calls for, and changes nothing on the page.
//
// The other palettes are their authors', credited on each theme.

export type ThemeScheme = "dark" | "light";

interface MonacoRule {
  token: string;
  foreground?: string;
  fontStyle?: string;
}

export interface MonacoThemeData {
  base: "vs" | "vs-dark";
  inherit: boolean;
  rules: MonacoRule[];
  colors: Record<string, string>;
}

export interface ExplorerTheme {
  id: string;
  name: string;
  scheme: ThemeScheme;
  /** Whose palette it is. */
  credit: string;
  /** The Studio's own tokens are used as the stylesheet has them: nothing is set on the Explorer but the scheme. */
  native?: boolean;
  /** The workbench. Six-digit hex. */
  ui: {
    /** The editor, and what the panels sit on. */
    background: string;
    /** Side panels, the dock, cards. */
    surface: string;
    /** Menus and other things that float. */
    popover: string;
    border: string;
    foreground: string;
    /** Secondary text. */
    muted: string;
    /** Fills behind quiet things: a hovered row, a code chip. */
    subtle: string;
    /** Links, the active tab, the Run button. */
    primary: string;
    /** Text on `primary`. */
    onPrimary: string;
    /** Where the Run button's gradient ends. */
    accent: string;
    success: string;
    warn: string;
    danger: string;
  };
  /** The code. Six-digit hex. */
  syntax: {
    comment: string;
    keyword: string;
    string: string;
    number: string;
    type: string;
    function: string;
    variable: string;
    constant: string;
    operator: string;
    tag: string;
    attribute: string;
    /** Object and JSON keys. */
    property: string;
    regexp: string;
    punctuation: string;
  };
  /** Where the editor differs from what `ui` gives it. `selection` may carry an alpha (#rrggbbaa). */
  editor?: {
    foreground?: string;
    lineHighlight?: string;
    selection?: string;
    lineNumber?: string;
    lineNumberActive?: string;
    cursor?: string;
  };
  /** GitHub's themes set comments upright; the rest slant them. */
  uprightComments?: boolean;
  /** A hand-made Monaco theme, used as it is in place of the one built from the palette. */
  monaco?: Pick<MonacoThemeData, "rules" | "colors">;
}

/** The setting that follows the Studio's light or dark mode. */
export const AUTO_THEME = "auto";
export const DLWAY_DARK = "dlway-dark";
export const DLWAY_LIGHT = "dlway-light";

// ─── Colour arithmetic ───────────────────────────────────────────────────────────────────────────

function channels(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16)) as [number, number, number];
}

const toHex = (value: number) => Math.round(Math.max(0, Math.min(255, value))).toString(16).padStart(2, "0");

/** `amount` of `b` mixed into `a`. */
export function mix(a: string, b: string, amount: number): string {
  const [from, to] = [channels(a), channels(b)];
  return `#${from.map((channel, i) => toHex(channel + (to[i] - channel) * amount)).join("")}`;
}

/** The colour at an opacity, as Monaco writes it: #rrggbbaa. */
export function withAlpha(hex: string, alpha: number): string {
  return `${hex.slice(0, 7)}${toHex(alpha * 255)}`;
}

/** "H S% L%" — how the Studio's tokens are written, so Tailwind's `hsl(var(--x) / α)` works on them. */
export function hslTriplet(hex: string): string {
  const [r, g, b] = channels(hex).map((channel) => channel / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const delta = max - min;
  let hue = 0;
  let saturation = 0;
  if (delta !== 0) {
    saturation = delta / (1 - Math.abs(2 * lightness - 1));
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue = (hue * 60 + 360) % 360;
  }
  const round = (value: number) => Math.round(value * 10) / 10;
  return `${round(hue)} ${round(saturation * 100)}% ${round(lightness * 100)}%`;
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast between two opaque colours: 1 (the same) to 21 (black on white). */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// ─── The themes ──────────────────────────────────────────────────────────────────────────────────

export const EXPLORER_THEMES: ExplorerTheme[] = [
  {
    id: DLWAY_DARK,
    name: "DLWAY Dark",
    scheme: "dark",
    credit: "The Studio's own",
    native: true,
    ui: { background: "#09090b", surface: "#0e0e11", popover: "#0e0e11", border: "#222226", foreground: "#f7f7f8", muted: "#9e9ea9", subtle: "#1d1d20", primary: "#886cf9", onPrimary: "#0b0b0e", accent: "#e272f3", success: "#49d3a1", warn: "#edb345", danger: "#ff6a65" },
    syntax: { comment: "#6e6e7c", keyword: "#a897fc", string: "#7dd3ae", number: "#f2be63", type: "#e8a3f6", function: "#c9befd", variable: "#e6e6ec", constant: "#f2be63", operator: "#b9b9c6", tag: "#a897fc", attribute: "#e8a3f6", property: "#c9befd", regexp: "#f29eb5", punctuation: "#9a9aa8" },
    monaco: {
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
        "editorSuggestWidget.selectedForeground": "#E6E6EC",
        "editorSuggestWidget.selectedIconForeground": "#E6E6EC",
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
    },
  },
  {
    id: "dracula",
    name: "Dracula",
    scheme: "dark",
    credit: "Zeno Rocha",
    ui: { background: "#282a36", surface: "#21222c", popover: "#21222c", border: "#3b3d4f", foreground: "#f8f8f2", muted: "#9aa0bd", subtle: "#343746", primary: "#bd93f9", onPrimary: "#1e1f29", accent: "#ff79c6", success: "#50fa7b", warn: "#ffb86c", danger: "#ff5555" },
    syntax: { comment: "#6272a4", keyword: "#ff79c6", string: "#f1fa8c", number: "#bd93f9", type: "#8be9fd", function: "#50fa7b", variable: "#f8f8f2", constant: "#bd93f9", operator: "#ff79c6", tag: "#ff79c6", attribute: "#50fa7b", property: "#8be9fd", regexp: "#ff5555", punctuation: "#f8f8f2" },
    editor: { lineHighlight: "#313341", selection: "#44475a", lineNumber: "#6272a4", cursor: "#f8f8f2" },
  },
  {
    id: "one-dark",
    name: "One Dark",
    scheme: "dark",
    credit: "Atom",
    ui: { background: "#282c34", surface: "#21252b", popover: "#21252b", border: "#3a3f4b", foreground: "#d7dae0", muted: "#9099a8", subtle: "#2c313a", primary: "#61afef", onPrimary: "#1b1f27", accent: "#c678dd", success: "#98c379", warn: "#e5c07b", danger: "#e06c75" },
    syntax: { comment: "#7f848e", keyword: "#c678dd", string: "#98c379", number: "#d19a66", type: "#e5c07b", function: "#61afef", variable: "#e06c75", constant: "#d19a66", operator: "#56b6c2", tag: "#e06c75", attribute: "#d19a66", property: "#e06c75", regexp: "#56b6c2", punctuation: "#abb2bf" },
    editor: { foreground: "#abb2bf", lineHighlight: "#2c313c", selection: "#3e4451", lineNumber: "#495162", lineNumberActive: "#abb2bf", cursor: "#528bff" },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    scheme: "dark",
    credit: "enkia",
    ui: { background: "#1a1b26", surface: "#16161e", popover: "#16161e", border: "#292e42", foreground: "#c0caf5", muted: "#8a93bd", subtle: "#232433", primary: "#7aa2f7", onPrimary: "#15161e", accent: "#bb9af7", success: "#9ece6a", warn: "#e0af68", danger: "#f7768e" },
    syntax: { comment: "#565f89", keyword: "#bb9af7", string: "#9ece6a", number: "#ff9e64", type: "#2ac3de", function: "#7aa2f7", variable: "#c0caf5", constant: "#ff9e64", operator: "#89ddff", tag: "#f7768e", attribute: "#bb9af7", property: "#7aa2f7", regexp: "#b4f9f8", punctuation: "#89ddff" },
    editor: { foreground: "#a9b1d6", lineHighlight: "#1e202e", selection: "#283457", lineNumber: "#363b54", lineNumberActive: "#787c99", cursor: "#c0caf5" },
  },
  {
    id: "nord",
    name: "Nord",
    scheme: "dark",
    credit: "Arctic Ice Studio",
    ui: { background: "#2e3440", surface: "#353b49", popover: "#3b4252", border: "#434c5e", foreground: "#eceff4", muted: "#a5afc2", subtle: "#3b4252", primary: "#88c0d0", onPrimary: "#2e3440", accent: "#81a1c1", success: "#a3be8c", warn: "#ebcb8b", danger: "#bf616a" },
    syntax: { comment: "#616e88", keyword: "#81a1c1", string: "#a3be8c", number: "#b48ead", type: "#8fbcbb", function: "#88c0d0", variable: "#d8dee9", constant: "#b48ead", operator: "#81a1c1", tag: "#81a1c1", attribute: "#8fbcbb", property: "#88c0d0", regexp: "#ebcb8b", punctuation: "#eceff4" },
    editor: { foreground: "#d8dee9", lineHighlight: "#3b4252", selection: "#434c5e", lineNumber: "#4c566a", lineNumberActive: "#d8dee9", cursor: "#d8dee9" },
  },
  {
    id: "github-dark",
    name: "GitHub Dark",
    scheme: "dark",
    credit: "GitHub",
    uprightComments: true,
    ui: { background: "#0d1117", surface: "#010409", popover: "#161b22", border: "#30363d", foreground: "#e6edf3", muted: "#8b949e", subtle: "#21262d", primary: "#58a6ff", onPrimary: "#0d1117", accent: "#bc8cff", success: "#3fb950", warn: "#d29922", danger: "#f85149" },
    syntax: { comment: "#8b949e", keyword: "#ff7b72", string: "#a5d6ff", number: "#79c0ff", type: "#ffa657", function: "#d2a8ff", variable: "#ffa657", constant: "#79c0ff", operator: "#ff7b72", tag: "#7ee787", attribute: "#79c0ff", property: "#7ee787", regexp: "#a5d6ff", punctuation: "#e6edf3" },
    editor: { lineHighlight: "#161b22", selection: "#1f6feb66", lineNumber: "#6e7681", cursor: "#58a6ff" },
  },
  {
    id: "monokai",
    name: "Monokai",
    scheme: "dark",
    credit: "Wimer Hazenberg",
    ui: { background: "#272822", surface: "#1e1f1c", popover: "#1e1f1c", border: "#3b3c35", foreground: "#f8f8f2", muted: "#a6a393", subtle: "#34352f", primary: "#66d9ef", onPrimary: "#1b1c18", accent: "#a6e22e", success: "#a6e22e", warn: "#fd971f", danger: "#f92672" },
    syntax: { comment: "#88846f", keyword: "#f92672", string: "#e6db74", number: "#ae81ff", type: "#66d9ef", function: "#a6e22e", variable: "#f8f8f2", constant: "#ae81ff", operator: "#f92672", tag: "#f92672", attribute: "#a6e22e", property: "#66d9ef", regexp: "#fd971f", punctuation: "#f8f8f2" },
    editor: { lineHighlight: "#3e3d32", selection: "#49483e", lineNumber: "#90908a", lineNumberActive: "#c2c2bf", cursor: "#f8f8f0" },
  },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    scheme: "dark",
    credit: "Catppuccin",
    ui: { background: "#1e1e2e", surface: "#181825", popover: "#181825", border: "#313244", foreground: "#cdd6f4", muted: "#a6adc8", subtle: "#313244", primary: "#cba6f7", onPrimary: "#11111b", accent: "#f5c2e7", success: "#a6e3a1", warn: "#f9e2af", danger: "#f38ba8" },
    syntax: { comment: "#9399b2", keyword: "#cba6f7", string: "#a6e3a1", number: "#fab387", type: "#f9e2af", function: "#89b4fa", variable: "#cdd6f4", constant: "#fab387", operator: "#89dceb", tag: "#89b4fa", attribute: "#f9e2af", property: "#89b4fa", regexp: "#f5c2e7", punctuation: "#9399b2" },
    editor: { lineHighlight: "#2a2b3c", selection: "#45475a", lineNumber: "#7f849c", lineNumberActive: "#b4befe", cursor: "#f5e0dc" },
  },
  {
    id: "night-owl",
    name: "Night Owl",
    scheme: "dark",
    credit: "Sarah Drasner",
    ui: { background: "#011627", surface: "#010e1a", popover: "#0b2942", border: "#122d42", foreground: "#d6deeb", muted: "#89a4bb", subtle: "#0b2942", primary: "#82aaff", onPrimary: "#011627", accent: "#c792ea", success: "#addb67", warn: "#ecc48d", danger: "#ef5350" },
    syntax: { comment: "#637777", keyword: "#c792ea", string: "#ecc48d", number: "#f78c6c", type: "#ffcb8b", function: "#82aaff", variable: "#d6deeb", constant: "#ff5874", operator: "#7fdbca", tag: "#7fdbca", attribute: "#addb67", property: "#7fdbca", regexp: "#5ca7e4", punctuation: "#d6deeb" },
    editor: { lineHighlight: "#011220", selection: "#1d3b53", lineNumber: "#4b6479", lineNumberActive: "#c5e4fd", cursor: "#80a4c2" },
  },
  {
    id: "gruvbox-dark",
    name: "Gruvbox Dark",
    scheme: "dark",
    credit: "Pavel Pertsev",
    ui: { background: "#282828", surface: "#1d2021", popover: "#32302f", border: "#3c3836", foreground: "#ebdbb2", muted: "#a89984", subtle: "#3c3836", primary: "#fe8019", onPrimary: "#1d2021", accent: "#fabd2f", success: "#b8bb26", warn: "#fabd2f", danger: "#fb4934" },
    syntax: { comment: "#928374", keyword: "#fb4934", string: "#b8bb26", number: "#d3869b", type: "#fabd2f", function: "#8ec07c", variable: "#83a598", constant: "#d3869b", operator: "#fe8019", tag: "#8ec07c", attribute: "#fabd2f", property: "#8ec07c", regexp: "#fe8019", punctuation: "#a89984" },
    editor: { lineHighlight: "#32302f", selection: "#504945", lineNumber: "#7c6f64", lineNumberActive: "#ebdbb2", cursor: "#ebdbb2" },
  },
  {
    id: DLWAY_LIGHT,
    name: "DLWAY Light",
    scheme: "light",
    credit: "The Studio's own",
    native: true,
    ui: { background: "#ffffff", surface: "#ffffff", popover: "#ffffff", border: "#e4e4e7", foreground: "#151519", muted: "#6b6b76", subtle: "#f4f4f5", primary: "#5a37e6", onPrimary: "#ffffff", accent: "#c32fda", success: "#00a16f", warn: "#cb7f00", danger: "#cc272e" },
    syntax: { comment: "#8a8a97", keyword: "#5a37e6", string: "#0f7f58", number: "#b45309", type: "#a21caf", function: "#4527c4", variable: "#1c1c24", constant: "#b45309", operator: "#52525e", tag: "#5a37e6", attribute: "#a21caf", property: "#4527c4", regexp: "#be185d", punctuation: "#6b6b78" },
    monaco: {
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
        "editorSuggestWidget.selectedForeground": "#1C1C24",
        "editorSuggestWidget.selectedIconForeground": "#1C1C24",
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
    },
  },
  {
    id: "github-light",
    name: "GitHub Light",
    scheme: "light",
    credit: "GitHub",
    uprightComments: true,
    ui: { background: "#ffffff", surface: "#f6f8fa", popover: "#ffffff", border: "#d0d7de", foreground: "#1f2328", muted: "#656d76", subtle: "#eef1f4", primary: "#0969da", onPrimary: "#ffffff", accent: "#8250df", success: "#1a7f37", warn: "#9a6700", danger: "#cf222e" },
    syntax: { comment: "#6e7781", keyword: "#cf222e", string: "#0a3069", number: "#0550ae", type: "#953800", function: "#8250df", variable: "#953800", constant: "#0550ae", operator: "#cf222e", tag: "#116329", attribute: "#0550ae", property: "#116329", regexp: "#116329", punctuation: "#1f2328" },
    editor: { lineHighlight: "#f6f8fa", selection: "#0969da33", lineNumber: "#8c959f", cursor: "#0969da" },
  },
  {
    id: "solarized-light",
    name: "Solarized Light",
    scheme: "light",
    credit: "Ethan Schoonover",
    // The panels are a step lighter than Solarized's base2, so its text colour still reads on them.
    ui: { background: "#fdf6e3", surface: "#f5efdc", popover: "#fdf6e3", border: "#ddd6c1", foreground: "#586e75", muted: "#657b83", subtle: "#eee8d5", primary: "#268bd2", onPrimary: "#002b36", accent: "#2aa198", success: "#859900", warn: "#b58900", danger: "#dc322f" },
    syntax: { comment: "#93a1a1", keyword: "#859900", string: "#2aa198", number: "#d33682", type: "#b58900", function: "#268bd2", variable: "#268bd2", constant: "#cb4b16", operator: "#859900", tag: "#268bd2", attribute: "#b58900", property: "#268bd2", regexp: "#dc322f", punctuation: "#657b83" },
    editor: { foreground: "#657b83", lineHighlight: "#eee8d5", selection: "#268bd233", lineNumber: "#93a1a1", lineNumberActive: "#586e75", cursor: "#657b83" },
  },
  {
    id: "catppuccin-latte",
    name: "Catppuccin Latte",
    scheme: "light",
    credit: "Catppuccin",
    ui: { background: "#eff1f5", surface: "#e6e9ef", popover: "#eff1f5", border: "#ccd0da", foreground: "#4c4f69", muted: "#6c6f85", subtle: "#dce0e8", primary: "#8839ef", onPrimary: "#ffffff", accent: "#1e66f5", success: "#40a02b", warn: "#df8e1d", danger: "#d20f39" },
    syntax: { comment: "#7c7f93", keyword: "#8839ef", string: "#40a02b", number: "#fe640b", type: "#df8e1d", function: "#1e66f5", variable: "#4c4f69", constant: "#fe640b", operator: "#04a5e5", tag: "#1e66f5", attribute: "#df8e1d", property: "#1e66f5", regexp: "#ea76cb", punctuation: "#7c7f93" },
    editor: { lineHighlight: "#e6e9ef", selection: "#acb0be80", lineNumber: "#8c8fa1", lineNumberActive: "#7287fd", cursor: "#dc8a78" },
  },
];

const THEMES_BY_ID = new Map(EXPLORER_THEMES.map((theme) => [theme.id, theme]));

export function findExplorerTheme(id: string): ExplorerTheme | undefined {
  return THEMES_BY_ID.get(id);
}

/** Whether a stored setting names something that can be shown. */
export function isThemeSetting(value: unknown): value is string {
  return value === AUTO_THEME || (typeof value === "string" && THEMES_BY_ID.has(value));
}

export interface ResolvedTheme {
  theme: ExplorerTheme;
  /** The Explorer is repainted: its root carries the theme. False for "Match Studio", which leaves the page as it is. */
  scoped: boolean;
}

/** The theme a setting means, given the Studio's own light or dark mode. */
export function resolveExplorerTheme(setting: string, studioScheme: ThemeScheme): ResolvedTheme {
  const chosen = setting === AUTO_THEME ? undefined : THEMES_BY_ID.get(setting);
  if (chosen) return { theme: chosen, scoped: true };
  return { theme: THEMES_BY_ID.get(studioScheme === "dark" ? DLWAY_DARK : DLWAY_LIGHT)!, scoped: false };
}

// ─── A theme as the Studio's tokens ──────────────────────────────────────────────────────────────

/** The tokens a theme sets on the Explorer's root (and on the element its menus open in). The
 *  scheme's class there has already given every token the Studio's value for that scheme; these
 *  replace the ones a palette speaks for. A native theme replaces none. */
export function themeTokens(theme: ExplorerTheme): Record<string, string> {
  if (theme.native) return {};
  const { ui } = theme;
  const triplets: Record<string, string> = {
    "--background": ui.background,
    "--foreground": ui.foreground,
    "--card": ui.surface,
    "--card-foreground": ui.foreground,
    "--popover": ui.popover,
    "--popover-foreground": ui.foreground,
    "--primary": ui.primary,
    "--primary-foreground": ui.onPrimary,
    "--secondary": ui.subtle,
    "--secondary-foreground": ui.foreground,
    "--muted": ui.subtle,
    "--muted-foreground": ui.muted,
    "--accent": ui.accent,
    "--accent-foreground": ui.onPrimary,
    "--destructive": ui.danger,
    "--destructive-foreground": contrast(ui.danger, "#ffffff") >= contrast(ui.danger, ui.background) ? "#ffffff" : ui.background,
    "--border": ui.border,
    "--input": ui.border,
    "--ring": ui.primary,
    "--success": ui.success,
    "--warning": ui.warn,
  };
  return {
    ...Object.fromEntries(Object.entries(triplets).map(([token, hex]) => [token, hslTriplet(hex)])),
    "--hub-success": ui.success,
    "--hub-warn": ui.warn,
    "--hub-danger": ui.danger,
  };
}

/** The class names that go with `themeTokens`: the scheme's token set, and the hook for the rules in
 *  app/globals.css that differ by scheme. */
export function themeClassName(theme: ExplorerTheme): string {
  return `explorer-theme ${theme.scheme === "dark" ? "dark" : "light-tokens"}`;
}

// ─── A theme as a Monaco theme ───────────────────────────────────────────────────────────────────

/** The id Monaco knows a theme by. The DLWAY ones keep the ids they have always had. */
export function monacoThemeId(theme: ExplorerTheme): string {
  return theme.id;
}

export function monacoThemeData(theme: ExplorerTheme): MonacoThemeData {
  const base = theme.scheme === "dark" ? "vs-dark" : "vs";
  if (theme.monaco) return { base, inherit: true, ...theme.monaco };

  const { ui, syntax } = theme;
  const editor = theme.editor ?? {};
  const dark = theme.scheme === "dark";
  const foreground = editor.foreground ?? ui.foreground;
  const selection = editor.selection ?? withAlpha(ui.primary, dark ? 0.3 : 0.2);
  const selectionTint = selection.slice(0, 7);
  const lineNumber = editor.lineNumber ?? mix(ui.background, ui.muted, 0.6);

  const colour = (token: string, hex: string, fontStyle?: string): MonacoRule => ({ token, foreground: hex.slice(1).toUpperCase(), ...(fontStyle ? { fontStyle } : {}) });
  // Every token Monaco's own base themes colour is named here, so nothing of theirs shows through.
  const rules: MonacoRule[] = [
    colour("", foreground),
    colour("invalid", ui.danger),
    colour("identifier", foreground),
    colour("variable", syntax.variable),
    colour("variable.parameter", syntax.variable),
    colour("variable.predefined", syntax.constant),
    colour("constant", syntax.constant),
    colour("comment", syntax.comment, theme.uprightComments ? undefined : "italic"),
    colour("number", syntax.number),
    colour("number.hex", syntax.number),
    colour("regexp", syntax.regexp),
    colour("annotation", syntax.attribute),
    colour("type", syntax.type),
    colour("type.identifier", syntax.type),
    colour("namespace", syntax.type),
    colour("delimiter", syntax.punctuation),
    colour("delimiter.html", syntax.punctuation),
    colour("delimiter.xml", syntax.punctuation),
    colour("tag", syntax.tag),
    colour("metatag", syntax.tag),
    colour("metatag.html", syntax.tag),
    colour("metatag.xml", syntax.tag),
    colour("metatag.content.html", syntax.attribute),
    colour("key", syntax.property),
    colour("string.key.json", syntax.property),
    colour("attribute.name", syntax.attribute),
    colour("attribute.value", syntax.string),
    colour("attribute.value.number.css", syntax.number),
    colour("attribute.value.unit.css", syntax.number),
    colour("attribute.value.hex.css", syntax.constant),
    colour("string", syntax.string),
    colour("string.value.json", syntax.string),
    colour("string.sql", syntax.string),
    colour("string.escape", syntax.constant),
    colour("string.link", syntax.function),
    colour("keyword", syntax.keyword),
    colour("keyword.flow", syntax.keyword),
    colour("keyword.json", syntax.constant),
    colour("storage", syntax.keyword),
    colour("operator", syntax.operator),
    colour("operator.scss", syntax.operator),
    colour("operator.sql", syntax.operator),
    colour("operator.swift", syntax.operator),
    colour("predefined", syntax.function),
    colour("predefined.sql", syntax.function),
    colour("function", syntax.function),
  ];

  const widget = ui.popover;
  const colors: Record<string, string> = {
    "editor.background": ui.background,
    "editor.foreground": foreground,
    "editorLineNumber.foreground": lineNumber,
    "editorLineNumber.activeForeground": editor.lineNumberActive ?? ui.foreground,
    "editor.lineHighlightBackground": editor.lineHighlight ?? mix(ui.background, ui.foreground, dark ? 0.06 : 0.04),
    "editor.lineHighlightBorder": "#00000000",
    "editor.selectionBackground": selection,
    "editor.inactiveSelectionBackground": withAlpha(selectionTint, selection.length > 7 ? 0.18 : 0.55),
    "editor.selectionHighlightBackground": withAlpha(ui.primary, 0.14),
    "editor.wordHighlightBackground": withAlpha(ui.primary, 0.12),
    "editor.findMatchBackground": withAlpha(ui.accent, 0.4),
    "editor.findMatchHighlightBackground": withAlpha(ui.accent, 0.18),
    "editorCursor.foreground": editor.cursor ?? ui.primary,
    "editorWhitespace.foreground": mix(ui.background, ui.foreground, 0.16),
    "editorIndentGuide.background1": mix(ui.background, ui.foreground, 0.09),
    "editorIndentGuide.activeBackground1": mix(ui.background, ui.foreground, 0.24),
    "editorBracketMatch.background": withAlpha(ui.primary, 0.14),
    "editorBracketMatch.border": withAlpha(ui.primary, 0.5),
    "editorGutter.background": ui.background,
    "editorOverviewRuler.border": "#00000000",
    "minimap.background": ui.background,
    "scrollbarSlider.background": withAlpha(ui.muted, 0.16),
    "scrollbarSlider.hoverBackground": withAlpha(ui.primary, 0.35),
    "scrollbarSlider.activeBackground": withAlpha(ui.primary, 0.5),
    "editorWidget.background": widget,
    "editorWidget.border": ui.border,
    "editorSuggestWidget.background": widget,
    "editorSuggestWidget.border": ui.border,
    "editorSuggestWidget.foreground": ui.foreground,
    "editorSuggestWidget.selectedBackground": withAlpha(ui.primary, 0.2),
    "editorSuggestWidget.selectedForeground": ui.foreground,
    "editorSuggestWidget.selectedIconForeground": ui.foreground,
    "editorSuggestWidget.highlightForeground": ui.primary,
    "editorHoverWidget.background": widget,
    "editorHoverWidget.border": ui.border,
    "input.background": ui.background,
    "input.foreground": ui.foreground,
    "input.border": ui.border,
    "focusBorder": withAlpha(ui.primary, 0.5),
    "list.hoverBackground": withAlpha(ui.foreground, 0.06),
    "list.activeSelectionBackground": withAlpha(ui.primary, 0.2),
    "list.activeSelectionForeground": ui.foreground,
    "editorError.foreground": ui.danger,
    "editorWarning.foreground": ui.warn,
    "diffEditor.insertedTextBackground": withAlpha(ui.success, 0.16),
    "diffEditor.removedTextBackground": withAlpha(ui.danger, 0.18),
    "diffEditor.insertedLineBackground": withAlpha(ui.success, 0.08),
    "diffEditor.removedLineBackground": withAlpha(ui.danger, 0.09),
  };
  return { base, inherit: true, rules, colors };
}
