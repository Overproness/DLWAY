// A minimal in-memory shim for the File System Access / OPFS APIs that
// lib/dataHub/storage.ts (and later lib/dataHub/storage/opfs.ts) depend on:
// navigator.storage.getDirectory(), dir.getDirectoryHandle(name, {create}),
// dir.getFileHandle(name, {create}), fileHandle.createWritable(),
// fileHandle.getFile(), dir.removeEntry(name), and directory async
// iteration yielding [name, handle] pairs (dir.entries()-shaped, which is
// what `for await (const [k, h] of dir)` uses).
//
// Our vitest environment ("node") has no DOM/OPFS at all, and there is no
// widely-used OPFS polyfill for Node, so any test that touches
// lib/dataHub/storage(.ts|/opfs.ts) must call installOpfsShim() first.

/** When set, every write to the shim fails with this error — a full disk, a revoked permission — until it is cleared. */
let writeFailure: Error | null = null;

export function setOpfsWriteFailure(error: Error | null): void {
  writeFailure = error;
}

interface StoredFile {
  name: string;
  chunks: Uint8Array[];
  type?: string;
}

class ShimFileHandle {
  readonly kind = "file" as const;
  constructor(
    public name: string,
    private readonly store: Map<string, StoredFile>,
  ) {}

  private get record(): StoredFile {
    let f = this.store.get(this.name);
    if (!f) {
      f = { name: this.name, chunks: [] };
      this.store.set(this.name, f);
    }
    return f;
  }

  async createWritable(): Promise<WritableStream<Uint8Array>> {
    if (writeFailure) throw writeFailure;
    const record = this.record;
    const chunks: Uint8Array[] = [];
    return new WritableStream<Uint8Array>({
      write(chunk) {
        chunks.push(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk as ArrayBufferLike));
      },
      close() {
        record.chunks = chunks;
      },
    });
  }

  async getFile(): Promise<File> {
    const record = this.record;
    return new File(record.chunks as BlobPart[], record.name, { type: record.type });
  }
}

class ShimDirectoryHandle {
  readonly kind = "directory" as const;
  private readonly dirs = new Map<string, ShimDirectoryHandle>();
  private readonly files = new Map<string, StoredFile>();

  constructor(public name: string) {}

  async getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<ShimDirectoryHandle> {
    let d = this.dirs.get(name);
    if (!d) {
      if (!opts?.create) throw new DOMException(`Directory not found: ${name}`, "NotFoundError");
      d = new ShimDirectoryHandle(name);
      this.dirs.set(name, d);
    }
    return d;
  }

  async getFileHandle(name: string, opts?: { create?: boolean }): Promise<ShimFileHandle> {
    if (!this.files.has(name)) {
      if (!opts?.create) throw new DOMException(`File not found: ${name}`, "NotFoundError");
      this.files.set(name, { name, chunks: [] });
    }
    return new ShimFileHandle(name, this.files);
  }

  async removeEntry(name: string, _opts?: { recursive?: boolean }): Promise<void> {
    if (this.files.delete(name)) return;
    if (this.dirs.delete(name)) return;
    throw new DOMException(`Entry not found: ${name}`, "NotFoundError");
  }

  async *[Symbol.asyncIterator](): AsyncIterableIterator<[string, ShimFileHandle | ShimDirectoryHandle]> {
    for (const [name, dir] of this.dirs.entries()) yield [name, dir];
    for (const name of this.files.keys()) yield [name, new ShimFileHandle(name, this.files)];
  }
}

let root: ShimDirectoryHandle | null = null;

function ensureNavigator(): void {
  if (typeof (globalThis as { navigator?: unknown }).navigator === "undefined") {
    (globalThis as { navigator?: unknown }).navigator = {};
  }
}

/** Installs a fresh in-memory OPFS root at `navigator.storage`. Call once per test (or in beforeEach). */
export function installOpfsShim(): void {
  root = new ShimDirectoryHandle("");
  writeFailure = null;
  ensureNavigator();
  Object.defineProperty(globalThis.navigator, "storage", {
    value: {
      getDirectory: async () => root!,
      estimate: async () => ({ usage: 0, quota: 1024 * 1024 * 1024 }),
      persist: async () => true,
      persisted: async () => true,
    },
    configurable: true,
  });
}

/** Wipes all stored state without touching the navigator.storage binding. */
export function resetOpfsShim(): void {
  root = new ShimDirectoryHandle("");
}

/** Removes the shim entirely — call in afterEach/afterAll to avoid leaking state across test files. */
export function uninstallOpfsShim(): void {
  root = null;
  writeFailure = null;
  const nav = (globalThis as { navigator?: { storage?: unknown } }).navigator;
  if (nav && "storage" in nav) delete nav.storage;
}
