// What the Code editor does with a file it finds while opening a project folder.
//
// The editor keeps every file's text in memory, and Save writes back any file whose text changed. So a file that is not text must never be
// read into that map: weights, Parquet and images would arrive as garbage, cost memory the size of the file, and could be overwritten with
// the garbage on Save. This module decides, from the name, the size and the first few kilobytes, whether a file is read as text or left
// out. A file that is left out still appears in the tree (with its size), is never in the text map, and is shown read-only.
//
// Pure functions over a name, a size and bytes, so they are tested without a browser. `readFileForEditor` takes anything shaped like a File.

/** A text file larger than this is not loaded into the editor. (A big CSV opens in the Data Hub, not as a buffer.) */
export const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024;
/** How much of an unfamiliar file is looked at to tell text from binary. */
export const SNIFF_BYTES = 8 * 1024;

export type SkipReason = "binary" | "too-large";

export interface SkippedFile {
  reason: SkipReason;
  size: number;
}

export type EditorRead = { kind: "text"; text: string } | { kind: "skipped"; skipped: SkippedFile };

/** Extensions read as text without looking inside (still subject to the size limit). */
const TEXT_EXTENSIONS = new Set([
  "txt", "md", "markdown", "rst", "json", "jsonl", "ndjson", "yaml", "yml", "toml", "ini", "cfg", "conf", "env", "csv", "tsv", "psv",
  "xml", "html", "htm", "css", "scss", "less", "svg", "js", "mjs", "cjs", "jsx", "ts", "tsx", "py", "pyi", "ipynb", "r", "sql", "sh", "bash",
  "ps1", "bat", "cmd", "c", "h", "cpp", "hpp", "cc", "rs", "go", "java", "kt", "swift", "rb", "php", "lua", "tex", "bib", "log", "lock",
  "gitignore", "dockerfile", "requirements",
]);

/** Extensions that are never text, so the file is not even opened. */
const BINARY_EXTENSIONS = new Set([
  "parquet", "pq", "arrow", "feather", "orc", "avro", "h5", "hdf5", "nc", "npy", "npz", "pkl", "pickle", "joblib", "pt", "pth", "ckpt",
  "safetensors", "onnx", "pb", "tflite", "bin", "gguf", "keras", "mlmodel", "db", "sqlite", "sqlite3", "duckdb",
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "ico", "heic", "avif", "mp3", "wav", "flac", "ogg", "m4a", "mp4", "mov", "avi", "mkv", "webm",
  "zip", "gz", "tgz", "bz2", "xz", "7z", "rar", "tar", "whl", "jar", "exe", "dll", "so", "dylib", "o", "a", "class", "wasm",
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "ttf", "otf", "woff", "woff2",
]);

function extensionOf(name: string): string {
  const base = name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name;
  const dot = base.lastIndexOf(".");
  // A name that is only an extension (".gitignore") is that extension; a name with no dot is "Dockerfile"-style and has none.
  return dot === -1 ? base.toLowerCase() : base.slice(dot + 1).toLowerCase();
}

/** What the name alone says. "unknown" means look inside. */
export function classifyByName(name: string): "text" | "binary" | "unknown" {
  const ext = extensionOf(name);
  if (BINARY_EXTENSIONS.has(ext)) return "binary";
  if (TEXT_EXTENSIONS.has(ext)) return "text";
  return "unknown";
}

/** Whether the first bytes of a file are text: no NUL byte, and valid UTF-8 (a character cut off at the end of the window does not count against it). */
export function looksLikeText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return true;
  for (let i = 0; i < bytes.length; i++) if (bytes[i] === 0) return false;
  try {
    // `stream: true` leaves an incomplete sequence at the very end for the next chunk instead of throwing.
    new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: true });
    return true;
  } catch {
    return false;
  }
}

/** The minimum a reader needs from a File (so tests do not need a browser). */
export interface ReadableFile {
  name: string;
  size: number;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
  text(): Promise<string>;
}

/** Decides whether to read a file as text, and reads it if so. */
export async function readFileForEditor(file: ReadableFile): Promise<EditorRead> {
  const byName = classifyByName(file.name);
  if (byName === "binary") return { kind: "skipped", skipped: { reason: "binary", size: file.size } };
  // An unfamiliar name is looked inside first (cheap: a few KB), so a large text file is called large and a large binary one binary.
  if (byName === "unknown") {
    const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
    if (!looksLikeText(head)) return { kind: "skipped", skipped: { reason: "binary", size: file.size } };
  }
  if (file.size > MAX_TEXT_FILE_BYTES) return { kind: "skipped", skipped: { reason: "too-large", size: file.size } };
  return { kind: "text", text: await file.text().catch(() => "") };
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** The short label the tree and the editor show for a file that was left out: "binary · 54 MB" or "large · 4.2 MB". */
export function skippedLabel(skipped: SkippedFile): string {
  return `${skipped.reason === "binary" ? "binary" : "large"} · ${formatSize(skipped.size)}`;
}

/** What the read-only editor shows in place of the file. */
export function skippedNotice(name: string, skipped: SkippedFile): string {
  const what = skipped.reason === "binary" ? "a binary file" : `larger than the ${formatSize(MAX_TEXT_FILE_BYTES)} the editor loads`;
  return `${name.split("/").pop()} is ${what} (${formatSize(skipped.size)}).\nIt is not loaded into the editor, and Save never touches it.`;
}
