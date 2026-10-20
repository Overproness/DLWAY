// Functional extension system for the studio.
//
// Unlike a fake marketplace, every extension here has a real, observable
// effect in the IDE:
//   - theme extensions choose one of the Explorer's colour themes (lib/studio/explorerThemes.ts)
//   - Prettier registers a real Monaco document-formatting provider
//     (powers Format Document, ⇧⌥F, and format-on-save)
//   - Material File Icons switches the Explorer to the Material icon pack (lib/studio/fileIcons.ts)
//   - Auto Save periodically flushes unsaved buffers (and to disk when a
//     real folder is open)
//
// Installed state persists in localStorage. Any change dispatches
// "studio:extensionsChanged" so the editor and Extensions view re-render.
//
// Themes and icon packs are the Explorer's own and can be chosen without any extension (its
// Appearance menu, and Settings); an extension for one is another way to the same setting.
import { getExplorerAppearance, setExplorerAppearance } from "@/lib/studio/explorerAppearance";
import { AUTO_THEME } from "@/lib/studio/explorerThemes";
import { DEFAULT_ICON_PACK } from "@/lib/studio/fileIcons";
import { runtimeAssetUrl } from "@/lib/ai/runtime-assets";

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
  /** The Explorer colour theme (lib/studio/explorerThemes.ts) a kind === "theme" extension chooses. */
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
const MATERIAL_ICONS_ID = "studio.material-file-icons";

// ── Registry ─────────────────────────────────────────────────────────────────
export const EXTENSION_REGISTRY: StudioExtension[] = [
  {
    id: "prettier.prettier-vscode", name: "Prettier: Code Formatter", publisher: "Prettier",
    description: "Format JavaScript, TypeScript, JSON, CSS and Markdown with Prettier. Enables Format Document (⇧⌥F) and Format-on-Save.",
    version: "3.3.3", category: "Formatters", tags: ["formatter", "prettier", "javascript", "typescript"],
    kind: "formatter",
    readme: "# Prettier\n\nLoads the Prettier standalone bundle and registers it as the document formatting provider for JS, TS, JSON, CSS and Markdown.\n\n- Run **Format Document** (⇧⌥F or the command palette)\n- Or enable **Format on Save** in Settings → Editor\n\nThe formatter runs entirely in your browser.",
  },
  {
    id: "studio.material-file-icons", name: "Material File Icons", publisher: "DLWAY",
    description: "The Material Icon Theme for the Explorer: colourful icons for hundreds of file types and named folders.",
    version: "1.2.0", category: "Other", tags: ["icons", "theme", "explorer"],
    kind: "icons",
    readme: "# Material File Icons\n\nSwitches the Explorer to the Material Icon Theme — in the file tree, on tabs, and wherever else a file is named. Disabling or uninstalling goes back to the Studio's own badges. The same choice, with the other icon packs, is in the Explorer's Appearance menu.",
  },
  {
    id: "studio.auto-save", name: "Auto Save", publisher: "DLWAY",
    description: "Automatically saves modified files every 15 seconds (writes to disk when a real folder is open).",
    version: "1.0.0", category: "Other", tags: ["save", "productivity"],
    kind: "utility",
    readme: "# Auto Save\n\nWhile enabled, all modified buffers are flushed every 15 seconds. If your project was opened with **Open Folder** (File System Access API), files are written to your real disk.",
  },
  {
    id: "theme.dracula", name: "Dracula Official", publisher: "Dracula Theme",
    description: "The famous dark theme, now for the studio editor.",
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
/** The Explorer's colour theme, while it is one an installed and enabled theme extension provides. */
export function getActiveEditorTheme(): string | null {
  if (!isBrowser) return null;
  const themeId = getExplorerAppearance().theme;
  const ext = EXTENSION_REGISTRY.find(e => e.themeId === themeId);
  if (!ext || !isEnabled(ext.id)) return null;
  return themeId;
}

export function setActiveEditorTheme(themeId: string | null) {
  setExplorerAppearance({ theme: themeId ?? AUTO_THEME });
  notifyChanged();
}

/** An extension that is switched off or removed takes what it chose with it. */
function withdrawExtension(id: string) {
  const ext = EXTENSION_REGISTRY.find(e => e.id === id);
  const appearance = getExplorerAppearance();
  if (ext?.themeId && appearance.theme === ext.themeId) setExplorerAppearance({ theme: AUTO_THEME });
  if (id === MATERIAL_ICONS_ID && appearance.icons === "material") setExplorerAppearance({ icons: DEFAULT_ICON_PACK });
}

// ── Prettier formatter (loaded from CDN on demand) ───────────────────────────
let prettierRegistered = false;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let prettierModules: { prettier: any; plugins: any[] } | null = null;

async function loadPrettier() {
  if (prettierModules) return prettierModules;
  const base = runtimeAssetUrl("https://unpkg.com/prettier@3.3.3");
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
  if (id === MATERIAL_ICONS_ID) setExplorerAppearance({ icons: "material" });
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
      "Installed from the VS Code Marketplace. Browser runtime support depends on whether DLWAY has a compatible adapter for this extension type.",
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
  withdrawExtension(id);
  saveExternalExtensions(getExternalExtensions().filter((extension) => extension.id !== id));
  syncAutoSave();
  notifyChanged();
}

export function setExtensionEnabled(id: string, enabled: boolean) {
  const map = getInstalledMap();
  if (map[id]) {
    map[id].enabled = enabled;
    saveInstalledMap(map);
    if (!enabled) withdrawExtension(id);
    else if (id === MATERIAL_ICONS_ID) setExplorerAppearance({ icons: "material" });
  }
  syncAutoSave();
  notifyChanged();
}

/**
 * Called from the editor's onMount with the monaco namespace. Registers the
 * Prettier provider and starts auto-save if enabled. (The colour themes are
 * the Explorer's own, registered by its editors before they mount.)
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyExtensionEffects(monaco: any) {
  registerPrettier(monaco);
  syncAutoSave();
}

/** Whether a real formatter is registered and enabled for a Monaco language id
 * (e.g. "javascript", "python") — for status-bar display, not a fake always-on check. */
export function isFormatterAvailable(languageId: string): boolean {
  return languageId in PRETTIER_PARSERS && isEnabled("prettier.prettier-vscode");
}
