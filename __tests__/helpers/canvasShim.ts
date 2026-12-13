// The browser's picture API for a test run under Node: `OffscreenCanvas`, `ImageData` and `createImageBitmap`, over @napi-rs/canvas (Skia). The picture steps (lib/ml/preprocessing/transforms/imaging)
// read a picture with createImageBitmap, draw it on an OffscreenCanvas, and write the result as a PNG with convertToBlob; with this in place they run their own code, the canvas being another
// implementation of the same calls (a browser's own canvas may round a pixel another way, which a test here cannot say).
import { createCanvas, loadImage, ImageData as NapiImageData } from "@napi-rs/canvas";

class OffscreenCanvasShim {
  private readonly canvas;
  constructor(readonly width: number, readonly height: number) {
    this.canvas = createCanvas(width, height);
  }
  getContext(kind: string) {
    return this.canvas.getContext(kind as "2d");
  }
  async convertToBlob(options?: { type?: string }): Promise<Blob> {
    return new Blob([new Uint8Array(this.canvas.toBuffer("image/png"))], { type: options?.type ?? "image/png" });
  }
}

export function installCanvasShim(): void {
  const g = globalThis as Record<string, unknown>;
  g.OffscreenCanvas = OffscreenCanvasShim;
  g.ImageData = NapiImageData;
  g.createImageBitmap = async (blob: Blob) => loadImage(Buffer.from(await blob.arrayBuffer()));
}

/** A picture as a data: URL, painted by `paint` (the cell of a table of pictures). */
export function pictureUrl(width: number, height: number, paint: (ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>) => void): string {
  const canvas = createCanvas(width, height);
  paint(canvas.getContext("2d"));
  return canvas.toDataURL("image/png");
}

/**
 * The browser's private file system (OPFS) for a test run under Node: `navigator.storage.getDirectory()` over a Map, enough for lib/dataHub/storage.ts (`getFileHandle`, `createWritable` taking a
 * stream, `getFile`). Returns what was written, by file name.
 */
export function installFakeOpfs(): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const fileHandle = (name: string) => ({
    kind: "file",
    name,
    async createWritable() {
      const chunks: Uint8Array[] = [];
      return new WritableStream<Uint8Array>({
        write(chunk) {
          chunks.push(chunk);
        },
        close() {
          files.set(name, Buffer.concat(chunks));
        },
      });
    },
    async getFile() {
      const bytes = files.get(name);
      if (!bytes) throw new DOMException("not found", "NotFoundError");
      return new File([new Uint8Array(bytes)], name);
    },
  });
  const directory = {
    async getDirectoryHandle() {
      return directory;
    },
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (!options?.create && !files.has(name)) throw new DOMException("not found", "NotFoundError");
      return fileHandle(name);
    },
    async removeEntry(name: string) {
      files.delete(name);
    },
  };
  const storage = { getDirectory: async () => directory };
  const nav = (globalThis as Record<string, unknown>).navigator;
  if (nav && typeof nav === "object") Object.defineProperty(nav, "storage", { value: storage, configurable: true });
  else Object.defineProperty(globalThis, "navigator", { value: { storage }, configurable: true });
  return files;
}

/**
 * The sandbox workers of lib/ml/preprocessing/sandboxBridge.ts for a test run under Node: a `Worker` that speaks the protocol of public/js-sandbox-worker.js (the rows are `hubData`, the code ends with
 * `return rows`) and of public/pyodide-worker.js (the rows are `df`, read back from `df` after the code ran, here by Python 3), so the bridge itself runs as it does in the browser.
 */
export function installFakeSandboxWorkers(runPython: (code: string, rows: unknown[]) => unknown[]): void {
  class FakeWorker {
    private listeners = new Set<(event: { data: unknown }) => void>();
    constructor(private readonly url: string | URL) {
      queueMicrotask(() => this.emit({ type: "ready" }));
    }
    addEventListener(type: string, listener: (event: { data: unknown }) => void) {
      if (type === "message") this.listeners.add(listener);
    }
    removeEventListener(type: string, listener: (event: { data: unknown }) => void) {
      if (type === "message") this.listeners.delete(listener);
    }
    private emit(data: unknown) {
      for (const listener of [...this.listeners]) listener({ data });
    }
    postMessage(message: { type: string; id: string; code: string; hubData?: unknown[]; dataIn?: unknown[] }) {
      if (message.type !== "run") return;
      setTimeout(async () => {
        try {
          if (String(this.url).includes("pyodide")) {
            this.emit({ id: message.id, type: "data-result", data: runPython(message.code, message.dataIn ?? []) });
          } else {
            const rows = await new Function("hubData", `"use strict"; ${message.code}`)(message.hubData);
            this.emit({ id: message.id, type: "result", data: rows });
          }
          this.emit({ id: message.id, type: "done" });
        } catch (error) {
          this.emit({ id: message.id, type: "error", text: error instanceof Error ? error.message : String(error) });
        }
      }, 0);
    }
  }
  (globalThis as Record<string, unknown>).Worker = FakeWorker;
}
