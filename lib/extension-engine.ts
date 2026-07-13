// Functional extension system for the studio.
//
// Unlike a fake marketplace, every extension here has a real, observable
// effect in the IDE:
//   - theme extensions register actual Monaco themes and can be set active
//   - Prettier registers a real Monaco document-formatting provider
//     (powers Format Document, ⇧⌥F, and format-on-save)
//   - Material File Icons changes the Explorer's file icon rendering
//   - Auto Save periodically flushes unsaved buffers (and to disk when a
//     real folder is open)
//
// Installed state persists in localStorage. Any change dispatches
// "studio:extensionsChanged" so the editor and Extensions view re-render.
const isBrowser = typeof window !== "undefined";

export type ExtensionKind = "theme" | "formatter" | "icons" | "utility" | "marketplace";

export interface StudioExtension {
  id: string;
  name: string;
  publisher: string;
  description: string;
  version: string;
  category: "Themes" | "Formatters" | "Other";
  tags: string[];
  kind: ExtensionKind;
  readme: string;
  /** Monaco theme id for kind === "theme" */
  themeId?: string;
  source?: "native" | "vscode-marketplace";
  marketplaceUrl?: string;
  downloadUrl?: string;
  installCount?: number;
  iconUrl?: string;
}

interface InstalledState {
  enabled: boolean;
  installedAt: number;
}

const INSTALLED_KEY = "studio:extensions";
const EXTERNAL_EXTENSIONS_KEY = "studio:externalExtensions";
const ACTIVE_THEME_KEY = "studio:activeEditorTheme";

// ── Monaco theme definitions ─────────────────────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const THEME_DEFS: Record<string, any> = {
  "dracula": {
    base: "vs-dark", inherit: true,
    rules: [
      { token: "comment", foreground: "6272a4", fontStyle: "italic" },
      { token: "string", foreground: "f1fa8c" },
      { token: "keyword", foreground: "ff79c6" },
      { token: "number", foreground: "bd93f9" },
      { token: "type", foreground: "8be9fd" },
      { token: "function", foreground: "50fa7b" },
      { token: "identifier", foreground: "f8f8f2" },
    ],
    colors: {
      "editor.background": "#282a36",
      "editor.foreground": "#f8f8f2",
      "editor.lineHighlightBackground": "#44475a55",
      "editorCursor.foreground": "#f8f8f2",
      "editor.selectionBackground": "#44475a",
    },
  },
  "monokai": {
    base: "vs-dark", inherit: true,
    rules: [
      { token: "comment", foreground: "75715e", fontStyle: "italic" },
      { token: "string", foreground: "e6db74" },
      { token: "keyword", foreground: "f92672" },
      { token: "number", foreground: "ae81ff" },
      { token: "type", foreground: "66d9ef", fontStyle: "italic" },
      { token: "function", foreground: "a6e22e" },
    ],
    colors: {
      "editor.background": "#272822",
      "editor.foreground": "#f8f8f2",
      "editor.lineHighlightBackground": "#3e3d3255",
      "editor.selectionBackground": "#49483e",
    },
  },
  "github-dark": {
    base: "vs-dark", inherit: true,
    rules: [
      { token: "comment", foreground: "8b949e" },
      { token: "string", foreground: "a5d6ff" },
      { token: "keyword", foreground: "ff7b72" },
      { token: "number", foreground: "79c0ff" },
      { token: "type", foreground: "ffa657" },
      { token: "function", foreground: "d2a8ff" },
    ],
    colors: {
      "editor.background": "#0d1117",
      "editor.foreground": "#c9d1d9",
      "editor.lineHighlightBackground": "#161b2288",
      "editor.selectionBackground": "#264f78",
    },
  },
  "solarized-light": {
    base: "vs", inherit: true,
    rules: [
      { token: "comment", foreground: "93a1a1", fontStyle: "italic" },
      { token: "string", foreground: "2aa198" },
      { token: "keyword", foreground: "859900" },
      { token: "number", foreground: "d33682" },
      { token: "type", foreground: "b58900" },
      { token: "function", foreground: "268bd2" },
    ],
    colors: {
      "editor.background": "#fdf6e3",
      "editor.foreground": "#657b83",
      "editor.lineHighlightBackground": "#eee8d5",
      "editor.selectionBackground": "#eee8d5",
    },
  },
  "night-owl": {
    base: "vs-dark", inherit: true,
    rules: [
      { token: "comment", foreground: "637777", fontStyle: "italic" },
      { token: "string", foreground: "ecc48d" },
      { token: "keyword", foreground: "c792ea" },
      { token: "number", foreground: "f78c6c" },
      { token: "type", foreground: "ffcb8b" },
      { token: "function", foreground: "82aaff" },
    ],
    colors: {
      "editor.background": "#011627",
      "editor.foreground": "#d6deeb",
      "editor.lineHighlightBackground": "#01121f",
      "editor.selectionBackground": "#1d3b53",
    },
  },
};

// ── Registry ─────────────────────────────────────────────────────────────────
export const EXTENSION_REGISTRY: StudioExtension[] = [
  {
    id: "prettier.prettier-vscode", name: "Prettier — Code Formatter", publisher: "Prettier",
    description: "Format JavaScript, TypeScript, JSON, CSS and Markdown with Prettier. Enables Format Document (⇧⌥F) and Format-on-Save.",
    version: "3.3.3", category: "Formatters", tags: ["formatter", "prettier", "javascript", "typescript"],
    kind: "formatter",
    readme: "# Prettier\n\nLoads the Prettier standalone bundle and registers it as the document formatting provider for JS, TS, JSON, CSS and Markdown.\n\n- Run **Format Document** (⇧⌥F or the command palette)\n- Or enable **Format on Save** in Settings → Editor\n\nThe formatter runs entirely in your browser.",
  },
  {
    id: "studio.material-file-icons", name: "Material File Icons", publisher: "DLWΛY",
    description: "Colorful material-style file icons for the Explorer tree.",
    version: "1.2.0", category: "Other", tags: ["icons", "theme", "explorer"],
    kind: "icons",
    readme: "# Material File Icons\n\nReplaces the default monochrome Explorer icons with colorful material-style badges per file type. Takes effect immediately in the Explorer and editor tabs.",
  },
  {
    id: "studio.auto-save", name: "Auto Save", publisher: "DLWΛY",
    description: "Automatically saves modified files every 15 seconds (writes to disk when a real folder is open).",
    version: "1.0.0", category: "Other", tags: ["save", "productivity"],
    kind: "utility",
    readme: "# Auto Save\n\nWhile enabled, all modified buffers are flushed every 15 seconds. If your project was opened with **Open Folder** (File System Access API), files are written to your real disk.",
  },
  {
    id: "theme.dracula", name: "Dracula Official", publisher: "Dracula Theme",
    description: "The famous dark theme — now for the studio editor.",
    version: "2.24.3", category: "Themes", tags: ["theme", "dark", "dracula"],
    kind: "theme", themeId: "dracula",
    readme: "# Dracula\n\nA dark theme with vivid purple/pink accents. After installing, click **Set Color Theme** to apply it to the editor.",
  },
  {
    id: "theme.monokai", name: "Monokai Classic", publisher: "monokai",
    description: "The classic Monokai color scheme for the editor.",
    version: "1.0.0", category: "Themes", tags: ["theme", "dark", "monokai"],
    kind: "theme", themeId: "monokai",
    readme: "# Monokai Classic\n\nThe TextMate classic. After installing, click **Set Color Theme** to apply.",
  },
  {
    id: "theme.github-dark", name: "GitHub Dark", publisher: "GitHub",
    description: "GitHub's dark theme for the editor.",
    version: "6.3.4", category: "Themes", tags: ["theme", "dark", "github"],
    kind: "theme", themeId: "github-dark",
    readme: "# GitHub Dark\n\nGitHub's dark color scheme. After installing, click **Set Color Theme** to apply.",
  },
  {
    id: "theme.solarized-light", name: "Solarized Light", publisher: "Ethan Schoonover",
    description: "Precision light theme with selective contrast.",
    version: "1.0.0", category: "Themes", tags: ["theme", "light", "solarized"],
    kind: "theme", themeId: "solarized-light",
    readme: "# Solarized Light\n\nThe classic low-contrast light palette. After installing, click **Set Color Theme** to apply.",
  },
  {
    id: "theme.night-owl", name: "Night Owl", publisher: "Sarah Drasner",
    description: "A theme fine-tuned for night coding sessions.",
    version: "2.0.1", category: "Themes", tags: ["theme", "dark", "night-owl"],
    kind: "theme", themeId: "night-owl",
    readme: "# Night Owl\n\nA dark theme optimized for low-light conditions and accessibility. After installing, click **Set Color Theme** to apply.",
  },
];

export function getExternalExtensions(): StudioExtension[] {
  if (!isBrowser) return [];

  try {
    const parsed = JSON.parse(
      localStorage.getItem(EXTERNAL_EXTENSIONS_KEY) || "[]",
    ) as StudioExtension[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveExternalExtensions(extensions: StudioExtension[]) {
  try {
    localStorage.setItem(EXTERNAL_EXTENSIONS_KEY, JSON.stringify(extensions));
  } catch {
    /* quota */
  }
}

export function getExtensionCatalog(): StudioExtension[] {
  const external = getExternalExtensions();
  const nativeIds = new Set(EXTENSION_REGISTRY.map((extension) => extension.id));
  return [
    ...EXTENSION_REGISTRY.map((extension) => ({
      ...extension,
      source: extension.source || "native" as const,
    })),
    ...external.filter((extension) => !nativeIds.has(extension.id)),
  ];
}

// ── Persistence ──────────────────────────────────────────────────────────────
export function getInstalledMap(): Record<string, InstalledState> {
  if (!isBrowser) return {};

  try {
    return JSON.parse(localStorage.getItem(INSTALLED_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveInstalledMap(map: Record<string, InstalledState>) {
  try { localStorage.setItem(INSTALLED_KEY, JSON.stringify(map)); } catch { /* quota */ }
}

function notifyChanged() {
  if (isBrowser) {
    window.dispatchEvent(new CustomEvent("studio:extensionsChanged"));
  }
}

function isEnabled(id: string): boolean {
  const st = getInstalledMap()[id];
  return !!st && st.enabled;
}

// ── Active theme ─────────────────────────────────────────────────────────────
export function getActiveEditorTheme(): string | null {
  if (!isBrowser) return null;

  const themeId = localStorage.getItem(ACTIVE_THEME_KEY);  if (!themeId) return null;
  // Only honor it while the providing extension is installed + enabled
  const ext = EXTENSION_REGISTRY.find(e => e.themeId === themeId);
  if (!ext || !isEnabled(ext.id)) return null;
  return themeId;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function setActiveEditorTheme(themeId: string | null, monaco?: any) {
  if (themeId) {
    localStorage.setItem(ACTIVE_THEME_KEY, themeId);
    if (monaco && THEME_DEFS[themeId]) {
      monaco.editor.defineTheme(themeId, THEME_DEFS[themeId]);
    }
  } else {
    localStorage.removeItem(ACTIVE_THEME_KEY);
  }
  notifyChanged();
}

// ── Prettier formatter (loaded from CDN on demand) ───────────────────────────
let prettierRegistered = false;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let prettierModules: { prettier: any; plugins: any[] } | null = null;

async function loadPrettier() {
  if (prettierModules) return prettierModules;
  const base = "https://unpkg.com/prettier@3.3.3";
  const [prettier, babel, estree, postcss, markdown, typescript] = await Promise.all([
    import(/* webpackIgnore: true */ `${base}/standalone.mjs`),
    import(/* webpackIgnore: true */ `${base}/plugins/babel.mjs`),
    import(/* webpackIgnore: true */ `${base}/plugins/estree.mjs`),
    import(/* webpackIgnore: true */ `${base}/plugins/postcss.mjs`),
    import(/* webpackIgnore: true */ `${base}/plugins/markdown.mjs`),
    import(/* webpackIgnore: true */ `${base}/plugins/typescript.mjs`),
  ]);
  prettierModules = {
    prettier,
    plugins: [babel.default ?? babel, estree.default ?? estree, postcss.default ?? postcss, markdown.default ?? markdown, typescript.default ?? typescript],
  };
  return prettierModules;
}

const PRETTIER_PARSERS: Record<string, string> = {
  javascript: "babel",
  typescript: "typescript",
  json: "json",
  css: "css",
  markdown: "markdown",
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function registerPrettier(monaco: any) {
  if (prettierRegistered) return;
  prettierRegistered = true;
  for (const [language, parser] of Object.entries(PRETTIER_PARSERS)) {
    monaco.languages.registerDocumentFormattingEditProvider(language, {
      displayName: "Prettier",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      async provideDocumentFormattingEdits(model: any) {
        if (!isEnabled("prettier.prettier-vscode")) return [];
        try {
          const { prettier, plugins } = await loadPrettier();
          const formatted = await prettier.format(model.getValue(), { parser, plugins });
          return [{ range: model.getFullModelRange(), text: formatted }];
        } catch (e) {
          console.warn("Prettier format failed:", e);
          return [];
        }
      },
    });
  }
}

// ── Auto save ────────────────────────────────────────────────────────────────
let autoSaveInterval: number | null = null;

function syncAutoSave() {
  const shouldRun = isEnabled("studio.auto-save");
  if (shouldRun && autoSaveInterval === null) {
    autoSaveInterval = window.setInterval(() => {
      window.dispatchEvent(new CustomEvent("studio:autoSave"));
    }, 15000);
  } else if (!shouldRun && autoSaveInterval !== null) {
    clearInterval(autoSaveInterval);
    autoSaveInterval = null;
  }
}

// ── Icons ────────────────────────────────────────────────────────────────────
export function areMaterialIconsEnabled(): boolean {
  return isEnabled("studio.material-file-icons");
}

// ── Lifecycle ────────────────────────────────────────────────────────────────
export async function installExtension(id: string) {
  const map = getInstalledMap();
  map[id] = { enabled: true, installedAt: Date.now() };
  saveInstalledMap(map);
  const ext = getExtensionCatalog().find(e => e.id === id);
  if (ext?.kind === "formatter") {
    // Pre-warm the prettier bundle so the first Format Document is instant
    loadPrettier().catch(() => { /* offline — will retry on format */ });
  }
  if (!isBrowser) return;
  syncAutoSave();
  notifyChanged();
}

export async function installExternalExtension(extension: StudioExtension) {
  const normalized: StudioExtension = {
    ...extension,
    kind: extension.kind || "marketplace",
    category: extension.category || "Other",
    source: "vscode-marketplace",
    readme:
      extension.readme ||
      "Installed from the VS Code Marketplace. Browser runtime support depends on whether DLWΛY has a compatible adapter for this extension type.",
  };
  const external = getExternalExtensions();
  saveExternalExtensions([
    normalized,
    ...external.filter((ext) => ext.id !== normalized.id),
  ]);
  await installExtension(normalized.id);
}

export function uninstallExtension(id: string) {
  const map = getInstalledMap();
  delete map[id];
  saveInstalledMap(map);
  const ext = EXTENSION_REGISTRY.find(e => e.id === id);
  if (ext?.themeId && localStorage.getItem(ACTIVE_THEME_KEY) === ext.themeId) {
    localStorage.removeItem(ACTIVE_THEME_KEY);
  }
  saveExternalExtensions(getExternalExtensions().filter((extension) => extension.id !== id));
  syncAutoSave();
  notifyChanged();
}

export function setExtensionEnabled(id: string, enabled: boolean) {
  const map = getInstalledMap();
  if (map[id]) {
    map[id].enabled = enabled;
    saveInstalledMap(map);
  }
  syncAutoSave();
  notifyChanged();
}

/**
 * Called from the editor's onMount with the monaco namespace. Registers all
 * themes for installed theme extensions, the Prettier provider, and starts
 * auto-save if enabled.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyExtensionEffects(monaco: any) {
  // Define all known themes up-front (cheap; lets "Set Color Theme" switch instantly)
  for (const [themeId, def] of Object.entries(THEME_DEFS)) {
    try { monaco.editor.defineTheme(themeId, def); } catch { /* invalid name */ }
  }
  registerPrettier(monaco);
  syncAutoSave();
}

/** Whether a real formatter is registered and enabled for a Monaco language id
 * (e.g. "javascript", "python") — for status-bar display, not a fake always-on check. */
export function isFormatterAvailable(languageId: string): boolean {
  return languageId in PRETTIER_PARSERS && isEnabled("prettier.prettier-vscode");
}
