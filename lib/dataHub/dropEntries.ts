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

/** Matches the folder picker's recursion depth (handleOpenFolder's scanDir). */
const MAX_DEPTH = 2;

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
): Promise<void> {
  if (entry.isFile) {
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
      await Promise.all(batch.map((child) => walkEntry(child, nextFolderPath, depth + 1, out)));
    } while (batch.length > 0);
  }
}

/** Walks a drag-and-drop DataTransfer (files and/or folders) into a flat file list. */
export async function readDroppedEntries(dataTransfer: DataTransfer): Promise<DroppedFile[]> {
  const items = Array.from(dataTransfer.items);
  const out: DroppedFile[] = [];
  const tasks: Promise<void>[] = [];

  for (const item of items) {
    if (item.kind !== "file") continue;
    const withEntry = item as DataTransferItem & {
      webkitGetAsEntry?: () => FileSystemEntryLike | null;
    };
    const entry = withEntry.webkitGetAsEntry?.();
    if (entry) {
      tasks.push(walkEntry(entry, "", 0, out));
    } else {
      const file = item.getAsFile();
      if (file) out.push({ file });
    }
  }

  await Promise.all(tasks);
  return out;
}
