"use client";

// The icon beside a file or a folder, wherever one is named: the tree, a tab, a search result, a
// problem, a changed file, Copilot. Which drawing it is depends on the icon pack the person chose
// (lib/studio/fileIcons.ts); every pack draws into the same square, so nothing moves when it changes.
// While a pack is still loading, and for anything it cannot draw, the Studio's own badge shows.

import { createElement } from "react";
import {
  Box,
  Braces,
  Database,
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileCog,
  FileImage,
  FileLock2,
  FileSpreadsheet,
  FileTerminal,
  FileText,
  FileType2,
  FileVideo,
  FolderClosed,
  FolderOpen,
  NotebookText,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { fileIconName, folderIconName, iconSource } from "@/lib/studio/fileIcons";
import { useExplorerLook } from "./ExplorerLook";
import { extensionOf } from "./files";
import { FileBadge } from "./ui";

type Glyph = LucideIcon;

const GLYPHS: [Glyph, string[]][] = [
  [Braces, ["json", "jsonc", "json5", "jsonl", "ndjson", "geojson"]],
  [NotebookText, ["ipynb"]],
  [FileSpreadsheet, ["csv", "tsv", "xlsx", "xls", "parquet", "arrow", "feather"]],
  [Database, ["db", "sqlite", "sqlite3", "sql"]],
  [Box, ["pt", "pth", "onnx", "safetensors", "tflite", "pb", "ckpt", "h5", "hdf5", "npy", "npz", "pkl", "pickle", "bin"]],
  [FileText, ["md", "markdown", "mdx", "rst", "txt", "pdf", "doc", "docx", "rtf", "tex", "log"]],
  [FileImage, ["png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "bmp", "tiff", "avif"]],
  [FileVideo, ["mp4", "mov", "webm", "mkv", "avi"]],
  [FileAudio, ["mp3", "wav", "flac", "ogg", "m4a"]],
  [FileArchive, ["zip", "tar", "gz", "tgz", "7z", "rar", "jar"]],
  [FileTerminal, ["sh", "bash", "zsh", "fish", "ps1", "bat", "cmd"]],
  [FileCog, ["yaml", "yml", "toml", "ini", "cfg", "conf", "env", "properties", "xml"]],
  [FileLock2, ["lock", "pem", "key", "crt", "cert"]],
  [FileType2, ["ttf", "otf", "woff", "woff2"]],
  [FileCode2, ["py", "pyi", "js", "jsx", "mjs", "cjs", "ts", "tsx", "html", "htm", "css", "scss", "sass", "less", "vue", "svelte", "c", "h", "cpp", "hpp", "cc", "cs", "java", "kt", "go", "rs", "rb", "php", "swift", "r", "jl", "lua", "dart", "scala", "m"]],
];
const GLYPH_BY_EXTENSION = new Map<string, Glyph>(GLYPHS.flatMap(([glyph, extensions]) => extensions.map((extension) => [extension, glyph] as const)));

/** The "Minimal" pack: one line icon per kind of file, in the colour of quiet text. */
function glyphFor(path: string): Glyph {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (name.startsWith(".env")) return FileCog;
  if (name.endsWith(".lock") || name.endsWith("-lock.json") || name.endsWith("-lock.yaml")) return FileLock2;
  return GLYPH_BY_EXTENSION.get(extensionOf(path)) ?? File;
}

function PackImage({ source, size, className }: { source: string; size: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- an SVG from the icon pack, as data
  return <img src={source} alt="" aria-hidden draggable={false} width={size} height={size} style={{ width: size, height: size }} className={cn("shrink-0 select-none", className)} />;
}

/** The icon of a file. `size` is the square it fills, in pixels. */
export function FileIcon({ path, size = 16, className }: { path: string; size?: number; className?: string }) {
  const look = useExplorerLook();
  if (look?.icons === "minimal") {
    return createElement(glyphFor(path), { "aria-hidden": true, style: { width: size, height: size }, strokeWidth: 1.7, className: cn("shrink-0 text-muted-foreground", className) });
  }
  if (look?.iconPack) {
    const { file, pack } = look.iconPack;
    const source = iconSource(file, pack, fileIconName(pack, path, look.scheme));
    if (source) return <PackImage source={source} size={size} className={className} />;
  }
  return <FileBadge path={path} size={size} className={className} />;
}

/** The icon of a folder, open or closed. */
export function FolderIcon({ path, open, size = 16, className }: { path: string; open: boolean; size?: number; className?: string }) {
  const look = useExplorerLook();
  if (look?.iconPack) {
    const { file, pack } = look.iconPack;
    const source = iconSource(file, pack, folderIconName(pack, path, open, look.scheme));
    if (source) return <PackImage source={source} size={size} className={className} />;
  }
  const Glyph = open ? FolderOpen : FolderClosed;
  // The Studio's own folder is a little smaller than the square, as it was before there were packs.
  const inner = Math.round(size * 0.875);
  return (
    <span aria-hidden style={{ width: size, height: size }} className={cn("grid shrink-0 place-items-center text-muted-foreground", className)}>
      <Glyph style={{ width: inner, height: inner }} />
    </span>
  );
}
