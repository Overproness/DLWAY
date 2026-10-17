// An in-memory stand-in for a FileSystemDirectoryHandle — the folder a project was opened from — with the parts
// lib/pipelines/portability/projectFolder.ts uses: nested directories, files that can be created, written (a string,
// a Blob or bytes, like the real writable) and read back, listing, and errors named as the real API names them.
// A test can make a file fail to write, or land short, to see what a step reports.

type Node = FakeDirectory | FakeFile;

function notFound(name: string): DOMException {
  return new DOMException(`"${name}" was not found`, "NotFoundError");
}

export class FakeFile {
  readonly kind = "file" as const;
  bytes = new Uint8Array();
  constructor(
    public name: string,
    private readonly root: FakeDirectory,
  ) {}

  async getFile(): Promise<File> {
    return new File([this.bytes as BlobPart], this.name);
  }

  async createWritable() {
    const chunks: Uint8Array[] = [];
    const file = this;
    const failure = this.root.failures.get(this.name);
    return {
      async write(data: string | Blob | ArrayBuffer | Uint8Array) {
        if (failure === "throw") throw new DOMException("The disk is full", "QuotaExceededError");
        if (typeof data === "string") chunks.push(new TextEncoder().encode(data));
        else if (data instanceof Blob) chunks.push(new Uint8Array(await data.arrayBuffer()));
        else chunks.push(data instanceof Uint8Array ? data : new Uint8Array(data));
      },
      async close() {
        const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
        let offset = 0;
        for (const c of chunks) {
          all.set(c, offset);
          offset += c.length;
        }
        file.bytes = failure === "short" ? all.slice(0, Math.max(0, all.length - 1)) : all;
      },
      async abort() {},
    };
  }
}

export class FakeDirectory {
  readonly kind = "directory" as const;
  private readonly children = new Map<string, Node>();
  /** Files (by name, in any folder) that fail: "throw" on write, or land "short". Shared by the whole tree. */
  failures: Map<string, "throw" | "short">;

  constructor(
    public name = "project",
    parent?: FakeDirectory,
  ) {
    this.failures = parent?.failures ?? new Map();
  }

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FakeDirectory> {
    const found = this.children.get(name);
    if (found instanceof FakeDirectory) return found;
    if (found) throw new DOMException(`"${name}" is a file`, "TypeMismatchError");
    if (!options?.create) throw notFound(name);
    const dir = new FakeDirectory(name, this);
    this.children.set(name, dir);
    return dir;
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FakeFile> {
    const found = this.children.get(name);
    if (found instanceof FakeFile) return found;
    if (found) throw new DOMException(`"${name}" is a folder`, "TypeMismatchError");
    if (!options?.create) throw notFound(name);
    const file = new FakeFile(name, this);
    this.children.set(name, file);
    return file;
  }

  async removeEntry(name: string): Promise<void> {
    if (!this.children.delete(name)) throw notFound(name);
  }

  async *entries(): AsyncGenerator<[string, Node]> {
    for (const entry of this.children) yield entry;
  }

  /** Test helpers ------------------------------------------------------------------------------------- */

  /** Puts a text file at a "/"-separated path, creating the folders. */
  async put(path: string, text: string): Promise<void> {
    const parts = path.split("/");
    let dir: FakeDirectory = this;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
    const file = await dir.getFileHandle(parts[parts.length - 1], { create: true });
    file.bytes = new TextEncoder().encode(text);
  }

  /** Puts a binary file at a "/"-separated path, creating the folders. */
  async putBytes(path: string, bytes: Uint8Array): Promise<void> {
    const parts = path.split("/");
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- walks down from this folder
    let dir: FakeDirectory = this;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
    const file = await dir.getFileHandle(parts[parts.length - 1], { create: true });
    file.bytes = new Uint8Array(bytes);
  }

  /** The bytes at a path, or null when there is no such file. */
  async readBytes(path: string): Promise<Uint8Array | null> {
    const parts = path.split("/");
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- walks down from this folder
    let dir: FakeDirectory = this;
    try {
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
      return (await dir.getFileHandle(parts[parts.length - 1])).bytes;
    } catch {
      return null;
    }
  }

  /** The text at a path, or null when there is no such file. */
  async read(path: string): Promise<string | null> {
    const parts = path.split("/");
    let dir: FakeDirectory = this;
    try {
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
      return await (await (await dir.getFileHandle(parts[parts.length - 1])).getFile()).text();
    } catch {
      return null;
    }
  }

  /** Every file path in the tree, sorted. */
  async listAll(prefix = ""): Promise<string[]> {
    const paths: string[] = [];
    for (const [name, node] of this.children) {
      if (node instanceof FakeDirectory) paths.push(...(await node.listAll(`${prefix}${name}/`)));
      else paths.push(`${prefix}${name}`);
    }
    return paths.sort();
  }
}

/** A folder handle typed as the real thing, for handing to code that expects one. */
export const asHandle = (dir: FakeDirectory): FileSystemDirectoryHandle => dir as unknown as FileSystemDirectoryHandle;
