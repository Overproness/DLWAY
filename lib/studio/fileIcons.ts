// The Explorer's file icon packs: which there are, and which icon a pack gives a file or a folder.
//
// Two packs are drawn by the Studio itself and need nothing loaded: the language badges it has
// always had, and plain line icons. The others are VS Code file icon themes — a subset of each,
// one JSON file per pack in public/icon-packs/, built by scripts/build-icon-packs.mjs. A pack is
// fetched the first time it is chosen and read here the way VS Code reads an icon theme: a file's
// whole name first, then its longest extension, then the pack's plain file icon.

import { useEffect, useSyncExternalStore } from "react";
import type { ThemeScheme } from "./explorerThemes";

export type IconPackId = "badges" | "minimal" | "material" | "catppuccin" | "symbols";

export interface IconPackInfo {
  id: IconPackId;
  name: string;
  description: string;
  /** Who drew it, for the packs that are not the Studio's. */
  credit?: string;
  homepage?: string;
  /** The file in public/icon-packs/ for a dark and for a light theme; absent for the packs drawn in code. */
  files?: Record<ThemeScheme, string>;
}

export const DEFAULT_ICON_PACK: IconPackId = "badges";

export const ICON_PACKS: IconPackInfo[] = [
  { id: "badges", name: "DLWAY Badges", description: "Two-letter badges, the Studio's own" },
  { id: "minimal", name: "Minimal", description: "Quiet line icons in one colour" },
  {
    id: "material",
    name: "Material Icon Theme",
    description: "Colourful icons for hundreds of file types and named folders.",
    credit: "Material Extensions · MIT",
    homepage: "https://github.com/material-extensions/vscode-material-icon-theme",
    files: { dark: "material", light: "material" },
  },
  {
    id: "catppuccin",
    name: "Catppuccin Icons",
    description: "Soft pastel outlines — Mocha on dark themes, Latte on light ones.",
    credit: "Catppuccin · MIT",
    homepage: "https://github.com/catppuccin/vscode-icons",
    files: { dark: "catppuccin-mocha", light: "catppuccin-latte" },
  },
  {
    id: "symbols",
    name: "Symbols",
    description: "Small, flat symbols; folders are coloured by what they hold.",
    credit: "Miguel Solorio · MIT",
    homepage: "https://github.com/miguelsolorio/vscode-symbols",
    files: { dark: "symbols", light: "symbols" },
  },
];

export function isIconPackId(value: unknown): value is IconPackId {
  return ICON_PACKS.some((pack) => pack.id === value);
}

export function iconPackInfo(id: IconPackId): IconPackInfo {
  return ICON_PACKS.find((pack) => pack.id === id) ?? ICON_PACKS[0];
}

// ─── A loaded pack ───────────────────────────────────────────────────────────────────────────────

interface IconAssociations {
  fileNames: Record<string, string>;
  fileExtensions: Record<string, string>;
  folderNames: Record<string, string>;
  folderNamesOpen: Record<string, string>;
}

/** The shape scripts/build-icon-packs.mjs writes. Icon names index `icons`, which holds each SVG. */
export interface IconPackData extends IconAssociations {
  name: string;
  version: string;
  source: string;
  license: string;
  licenseText: string;
  file: string;
  folder: string;
  folderOpen: string;
  /** What a light theme swaps: the same tables, holding only what differs. */
  light?: Partial<IconAssociations> & { file?: string; folder?: string; folderOpen?: string };
  icons: Record<string, string>;
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1).toLowerCase();

function fileIconIn(tables: Partial<IconAssociations>, name: string): string | undefined {
  const byName = tables.fileNames?.[name];
  if (byName) return byName;
  // The longest extension wins: "d.ts" before "ts".
  for (let dot = name.indexOf("."); dot !== -1; dot = name.indexOf(".", dot + 1)) {
    const icon = tables.fileExtensions?.[name.slice(dot + 1)];
    if (icon) return icon;
  }
  return undefined;
}

/** The name of the icon a pack gives a file. Always one the pack can draw. */
export function fileIconName(pack: IconPackData, path: string, scheme: ThemeScheme): string {
  const name = baseName(path);
  const light = scheme === "light" ? pack.light : undefined;
  const icon = (light && fileIconIn(light, name)) ?? fileIconIn(pack, name) ?? light?.file ?? pack.file;
  return pack.icons[icon] ? icon : pack.file;
}

/** `.github`, `_private` and `__tests__` are `github`, `private` and `tests` to a pack. */
function plainFolderName(name: string): string {
  const wrapped = /^__(.+)__$/.exec(name);
  if (wrapped) return wrapped[1];
  return name.replace(/^[._]/, "");
}

function folderIconIn(tables: Partial<IconAssociations>, name: string, open: boolean): string | undefined {
  for (const spelling of name === plainFolderName(name) ? [name] : [name, plainFolderName(name)]) {
    const closed = tables.folderNames?.[spelling];
    const opened = open ? tables.folderNamesOpen?.[spelling] : undefined;
    // A pack with no opened drawing for a named folder keeps showing the closed one.
    if (opened ?? closed) return opened ?? closed;
  }
  return undefined;
}

/** The name of the icon a pack gives a folder, open or closed. */
export function folderIconName(pack: IconPackData, path: string, open: boolean, scheme: ThemeScheme): string {
  const name = baseName(path);
  const light = scheme === "light" ? pack.light : undefined;
  const fallback = open ? (light?.folderOpen ?? pack.folderOpen) : (light?.folder ?? pack.folder);
  const icon = (light && folderIconIn(light, name, open)) ?? folderIconIn(pack, name, open) ?? fallback;
  return pack.icons[icon] ? icon : fallback;
}

// ─── Loading ─────────────────────────────────────────────────────────────────────────────────────

const loaded = new Map<string, IconPackData>();
const loading = new Map<string, Promise<IconPackData | null>>();
const sources = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;

function announce(): void {
  version++;
  for (const listener of listeners) listener();
}

/** The pack file a pack and a scheme mean, or null for a pack drawn in code. */
export function iconPackFile(id: IconPackId, scheme: ThemeScheme): string | null {
  return iconPackInfo(id).files?.[scheme] ?? null;
}

export function loadIconPack(file: string): Promise<IconPackData | null> {
  const known = loaded.get(file);
  if (known) return Promise.resolve(known);
  let request = loading.get(file);
  if (!request) {
    request = fetch(`/icon-packs/${file}.json`)
      .then((response) => (response.ok ? (response.json() as Promise<IconPackData>) : Promise.reject(new Error(`Icon pack ${file}: ${response.status}`))))
      .then((pack) => {
        loaded.set(file, pack);
        announce();
        return pack;
      })
      .catch(() => {
        // Offline, or the file is missing: the Explorer keeps its badges, and the next thing that
        // needs the pack asks again.
        loading.delete(file);
        return null;
      });
    loading.set(file, request);
  }
  return request;
}

/** Puts a pack in place without fetching it (tests, and anything that already holds the JSON). */
export function provideIconPack(file: string, pack: IconPackData): void {
  loaded.set(file, pack);
  announce();
}

/** An icon as an image source. An `<img>` keeps each SVG's ids and styles to itself, and runs nothing in it. */
export function iconSource(file: string, pack: IconPackData, icon: string): string | null {
  const key = `${file}/${icon}`;
  const known = sources.get(key);
  if (known) return known;
  const svg = pack.icons[icon];
  if (!svg) return null;
  const source = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  sources.set(key, source);
  return source;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A pack's file and its contents, once they are here: null for a pack drawn in code, and while a
 *  pack is on its way (whoever shows icons draws the badges meanwhile, and again when it lands). */
export function useIconPack(id: IconPackId, scheme: ThemeScheme): { file: string; pack: IconPackData } | null {
  const file = iconPackFile(id, scheme);
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
  useEffect(() => {
    if (file) void loadIconPack(file);
  }, [file]);
  const pack = file ? loaded.get(file) : undefined;
  return file && pack ? { file, pack } : null;
}
