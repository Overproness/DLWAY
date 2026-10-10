// How the Explorer looks, as the person set it: a colour theme (lib/studio/explorerThemes.ts) and a
// file icon pack (lib/studio/fileIcons.ts). Kept in this browser, and read by everything that shows
// the Explorer or a file's icon — the editor, its panels, Copilot, Settings — so a change made in
// one place shows in all of them at once, in every open tab.

import { useSyncExternalStore } from "react";
import { AUTO_THEME, isThemeSetting } from "./explorerThemes";
import { DEFAULT_ICON_PACK, isIconPackId, type IconPackId } from "./fileIcons";

export interface ExplorerAppearance {
  /** A theme's id, or "auto" to follow the Studio's light or dark mode. */
  theme: string;
  icons: IconPackId;
}

export const DEFAULT_APPEARANCE: ExplorerAppearance = { theme: AUTO_THEME, icons: DEFAULT_ICON_PACK };

/** Asks the Explorer's header to open its Appearance menu, on one of its two lists (`detail.tab`). */
export const OPEN_APPEARANCE_EVENT = "studio:explorerAppearance";
export type AppearanceTab = "theme" | "icons";

const STORAGE_KEY = "studio:explorerAppearance";
/** Where the theme extensions used to keep the editor's theme; read once, for whoever had set one. */
const LEGACY_THEME_KEY = "studio:activeEditorTheme";

const listeners = new Set<() => void>();
let current: ExplorerAppearance | null = null;

function read(): ExplorerAppearance {
  if (typeof window === "undefined") return DEFAULT_APPEARANCE;
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<ExplorerAppearance> | null;
    if (stored && typeof stored === "object") {
      return { theme: isThemeSetting(stored.theme) ? stored.theme : AUTO_THEME, icons: isIconPackId(stored.icons) ? stored.icons : DEFAULT_ICON_PACK };
    }
    const legacy = localStorage.getItem(LEGACY_THEME_KEY);
    if (isThemeSetting(legacy)) return { ...DEFAULT_APPEARANCE, theme: legacy };
  } catch {
    /* storage unavailable, or not JSON: the defaults */
  }
  return DEFAULT_APPEARANCE;
}

export function getExplorerAppearance(): ExplorerAppearance {
  current ??= read();
  return current;
}

export function setExplorerAppearance(change: Partial<ExplorerAppearance>): void {
  const previous = getExplorerAppearance();
  const next: ExplorerAppearance = {
    theme: change.theme !== undefined && isThemeSetting(change.theme) ? change.theme : previous.theme,
    icons: change.icons !== undefined && isIconPackId(change.icons) ? change.icons : previous.icons,
  };
  if (next.theme === previous.theme && next.icons === previous.icons) return;
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* quota: the choice still holds for this session */
  }
  for (const listener of listeners) listener();
}

function onStorage(event: StorageEvent): void {
  if (event.key !== STORAGE_KEY) return;
  current = read();
  for (const listener of listeners) listener();
}

export function subscribeExplorerAppearance(listener: () => void): () => void {
  if (listeners.size === 0 && typeof window !== "undefined") window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

export function useExplorerAppearance(): ExplorerAppearance {
  return useSyncExternalStore(subscribeExplorerAppearance, getExplorerAppearance, () => DEFAULT_APPEARANCE);
}

/** Forgets what was read, so the next read goes to storage again. For tests. */
export function resetExplorerAppearanceCache(): void {
  current = null;
}
