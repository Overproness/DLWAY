// Files brought into a project from outside: dropped on the Explorer, pasted, or picked with "Add files". A dropped folder comes with
// everything inside it. Each file keeps its path relative to what was dropped, and a name already taken gets " (1)", " (2)"… so nothing
// in the project is overwritten.

import { skippedName } from "./folderSync";

export interface IncomingFile {
  /** Relative to the folder it goes into: "data.csv", or "images/cat.png" from a dropped folder. */
  path: string;
  file: File;
}

/** The most files one drop brings in. */
export const IMPORT_FILE_CAP = 5000;

interface EntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (ok: (file: File) => void, fail: (error: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (entries: EntryLike[]) => void, fail: (error: unknown) => void) => void };
}

async function walk(entry: EntryLike, base: string, out: IncomingFile[]): Promise<void> {
  if (out.length >= IMPORT_FILE_CAP || skippedName(entry.name)) return;
  const path = base ? `${base}/${entry.name}` : entry.name;
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((ok, fail) => entry.file!(ok, fail));
    out.push({ path, file });
    return;
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    // A directory reader hands out its entries in batches until it hands out none.
    for (;;) {
      const batch = await new Promise<EntryLike[]>((ok, fail) => reader.readEntries(ok, fail));
      if (batch.length === 0) break;
      for (const child of batch) await walk(child, path, out);
    }
  }
}

/** The files in a drop or a paste, folders included. The entries are taken before the first wait, as the browser requires. */
export function filesFromDataTransfer(data: DataTransfer): Promise<IncomingFile[]> {
  const entries: EntryLike[] = [];
  const loose: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== "file") continue;
    const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => EntryLike | null }).webkitGetAsEntry?.();
    if (entry) entries.push(entry);
    else {
      const file = item.getAsFile();
      if (file) loose.push(file);
    }
  }
  // Some browsers give a paste only as files.
  if (entries.length === 0 && loose.length === 0) loose.push(...Array.from(data.files ?? []));
  return (async () => {
    const out: IncomingFile[] = loose.map((file) => ({ path: pastedName(file), file }));
    for (const entry of entries) await walk(entry, "", out);
    return out.slice(0, IMPORT_FILE_CAP);
  })();
}

/** A pasted screenshot arrives as "image.png" every time; it is given the time instead, so two pastes do not look alike. */
function pastedName(file: File): string {
  if (file.name && file.name !== "image.png") return file.name;
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  return `pasted-${stamp}.${(file.type.split("/")[1] || "png").replace("jpeg", "jpg")}`;
}

/** Files from an <input type="file">; a folder input keeps the paths inside the picked folder. */
export function filesFromInput(list: FileList): IncomingFile[] {
  return Array.from(list)
    .map((file) => ({ path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name, file }))
    .filter((f) => !f.path.split("/").some(skippedName))
    .slice(0, IMPORT_FILE_CAP);
}

/** `path`, or the first free "name (n).ext" beside it. */
export function freePath(path: string, taken: (path: string) => boolean): string {
  if (!taken(path)) return path;
  const slash = path.lastIndexOf("/");
  const folder = slash >= 0 ? path.slice(0, slash + 1) : "";
  const name = path.slice(slash + 1);
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 1; ; n++) {
    const next = `${folder}${stem} (${n})${ext}`;
    if (!taken(next)) return next;
  }
}

/**
 * Where each incoming file goes. A dropped folder whose name is taken is renamed as a whole ("data (1)/a.csv", "data (1)/b.csv"),
 * so its files stay together; a single file whose name is taken is renamed on its own.
 */
export function placeIncoming(files: readonly IncomingFile[], parent: string, taken: (path: string) => boolean): { from: IncomingFile; to: string }[] {
  const prefix = parent ? `${parent}/` : "";
  const topRenamed = new Map<string, string>();
  const used = new Set<string>();
  const isTaken = (p: string) => taken(p) || used.has(p);
  return files.map((from) => {
    const slash = from.path.indexOf("/");
    let to: string;
    if (slash > 0) {
      const top = from.path.slice(0, slash);
      if (!topRenamed.has(top)) topRenamed.set(top, freePath(prefix + top, (p) => taken(p)));
      to = `${topRenamed.get(top)}${from.path.slice(slash)}`;
      if (isTaken(to)) to = freePath(to, isTaken);
    } else {
      to = freePath(prefix + from.path, isTaken);
    }
    used.add(to);
    return { from, to };
  });
}
