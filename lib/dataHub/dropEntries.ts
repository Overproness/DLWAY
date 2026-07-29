import { toast } from "sonner";

export interface DroppedFile {
  file: File;
  folderPath?: string;
}

interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
}
interface FileSystemFileEntryLike extends FileSystemEntryLike {
  isFile: true;
  file(success: (file: File) => void, error?: (err: unknown) => void): void;
}
interface FileSystemDirectoryEntryLike extends FileSystemEntryLike {
  isDirectory: true;
  createReader(): {
    readEntries(
      success: (entries: FileSystemEntryLike[]) => void,
      error?: (err: unknown) => void,
    ): void;
  };
}

// Generous enough that no realistic extracted-zip/Kaggle folder structure hits it (deeply nested
// class-per-folder image datasets rarely exceed 3-4 levels) — matches the folder picker's
// recursion depth (handleOpenFolder's scanDir in DataHub.tsx). MAX_FILES is a total-file safety
// valve independent of depth, so a pathologically wide (not deep) tree can't run away either.
const MAX_DEPTH = 12;
const MAX_FILES = 20000;

function readEntryFile(entry: FileSystemFileEntryLike): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

function readDirectoryBatch(
  reader: ReturnType<FileSystemDirectoryEntryLike["createReader"]>,
): Promise<FileSystemEntryLike[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

async function walkEntry(
  entry: FileSystemEntryLike,
  folderPath: string,
  depth: number,
  out: DroppedFile[],
  truncated: { hit: boolean },
): Promise<void> {
  if (truncated.hit) return;
  if (entry.isFile) {
    if (out.length >= MAX_FILES) {
      truncated.hit = true;
      return;
    }
    const file = await readEntryFile(entry as FileSystemFileEntryLike);
    out.push({ file, folderPath: folderPath || undefined });
    return;
  }
  if (entry.isDirectory && depth <= MAX_DEPTH) {
    const dirEntry = entry as FileSystemDirectoryEntryLike;
    const reader = dirEntry.createReader();
    const nextFolderPath = folderPath ? `${folderPath}/${entry.name}` : entry.name;
    // readEntries() may not return every entry in one call — keep reading until it's empty.
    let batch: FileSystemEntryLike[];
    do {
      batch = await readDirectoryBatch(reader);
      await Promise.all(batch.map((child) => walkEntry(child, nextFolderPath, depth + 1, out, truncated)));
    } while (batch.length > 0 && !truncated.hit);
  }
}

/** Walks a drag-and-drop DataTransfer (files and/or folders) into a flat file list. Silently
 *  truncating a huge drop would leave students wondering why half their dataset is missing, so a
 *  toast fires once if the MAX_FILES safety valve is hit. */
export async function readDroppedEntries(dataTransfer: DataTransfer): Promise<DroppedFile[]> {
  const items = Array.from(dataTransfer.items);
  const out: DroppedFile[] = [];
  const truncated = { hit: false };
  const tasks: Promise<void>[] = [];

  for (const item of items) {
    if (item.kind !== "file") continue;
    const withEntry = item as DataTransferItem & {
      webkitGetAsEntry?: () => FileSystemEntryLike | null;
    };
    const entry = withEntry.webkitGetAsEntry?.();
    if (entry) {
      tasks.push(walkEntry(entry, "", 0, out, truncated));
    } else {
      const file = item.getAsFile();
      if (file) out.push({ file });
    }
  }

  await Promise.all(tasks);
  if (truncated.hit) {
    toast.warning(`Stopped after ${MAX_FILES.toLocaleString()} files`, {
      description: "This drop contained more files than that — only the first batch was imported.",
    });
  }
  return out;
}
