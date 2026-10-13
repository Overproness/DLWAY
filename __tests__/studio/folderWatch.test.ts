import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { probeDirectory, probeFile, probePath, supportsFolderObserver, watchHandle } from "@/lib/studio/folderWatch";

type Permission = "granted" | "denied" | "prompt";

const notFound = () => new DOMException("gone", "NotFoundError");

function directory(options: { permission?: Permission; listing?: () => Promise<unknown>; children?: Record<string, "file" | "dir" | Record<string, unknown>> } = {}) {
  const { permission = "granted", listing = async () => ({ done: true, value: undefined }), children = {} } = options;
  const handle = {
    kind: "directory",
    name: "project",
    queryPermission: async () => permission,
    values: () => ({ next: listing }),
    getDirectoryHandle: async (name: string) => {
      const child = children[name];
      if (!child || child === "file") throw child === "file" ? new DOMException("not a directory", "TypeMismatchError") : notFound();
      return directory({ permission, children: typeof child === "object" ? (child as Record<string, "file" | "dir">) : {} });
    },
    getFileHandle: async (name: string) => {
      if (children[name] !== "file") throw notFound();
      return {};
    },
  };
  return handle as unknown as FileSystemDirectoryHandle;
}

function file(options: { permission?: Permission; read?: () => Promise<unknown> } = {}) {
  const { permission = "granted", read = async () => ({}) } = options;
  return { kind: "file", queryPermission: async () => permission, getFile: read } as unknown as FileSystemFileHandle;
}

describe("probes", () => {
  it("says a folder that lists is present", async () => {
    expect(await probeDirectory(directory())).toBe("present");
  });

  it("says a folder the browser can no longer find is missing", async () => {
    expect(await probeDirectory(directory({ listing: async () => { throw notFound(); } }))).toBe("missing");
  });

  it("never calls a folder missing when it simply can't be read yet (permission not granted)", async () => {
    // After a browser restart the stored handle needs a click to be read again; that is not deletion.
    expect(await probeDirectory(directory({ permission: "prompt", listing: async () => { throw notFound(); } }))).toBe("unknown");
    expect(await probeDirectory(directory({ permission: "denied" }))).toBe("unknown");
  });

  it("treats other failures (I/O errors, a locked drive) as unknown, not missing", async () => {
    expect(await probeDirectory(directory({ listing: async () => { throw new DOMException("busy", "NotReadableError"); } }))).toBe("unknown");
  });

  it("probes a file the same way", async () => {
    expect(await probeFile(file())).toBe("present");
    expect(await probeFile(file({ read: async () => { throw notFound(); } }))).toBe("missing");
    expect(await probeFile(file({ permission: "prompt", read: async () => { throw notFound(); } }))).toBe("unknown");
    expect(await probeFile(file({ read: async () => { throw new DOMException("denied", "NotAllowedError"); } }))).toBe("unknown");
  });

  it("probes a path under a folder, and treats a missing parent folder as a missing file", async () => {
    const root = directory({ children: { ".dlway": { archive: { "a.dlway": "file" } } } });
    expect(await probePath(root, ".dlway/archive/a.dlway")).toBe("present");
    expect(await probePath(root, ".dlway/archive/b.dlway")).toBe("missing");
    expect(await probePath(root, ".dlway/nope/a.dlway")).toBe("missing");
    expect(await probePath(directory({ permission: "prompt" }), "a.txt")).toBe("unknown");
  });
});

describe("watchHandle", () => {
  const realWindow = (globalThis as { window?: unknown }).window;
  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { window?: unknown }).window = realWindow;
  });

  it("reports probe-only where the browser has no FileSystemObserver (Firefox, Safari)", async () => {
    (globalThis as { window?: unknown }).window = {};
    expect(supportsFolderObserver()).toBe(false);
    const watch = await watchHandle(directory(), () => {});
    expect(watch.mode).toBe("probe-only");
    watch.stop();
  });

  describe("with FileSystemObserver", () => {
    let emit: () => void;
    const disconnect = vi.fn();
    const observe = vi.fn(async () => {});

    beforeEach(() => {
      disconnect.mockClear();
      observe.mockClear();
      class FakeObserver {
        constructor(callback: (records: unknown[], observer: unknown) => void) {
          emit = () => callback([{ type: "disappeared" }], this);
        }
        observe = observe;
        disconnect = disconnect;
      }
      (globalThis as { window?: unknown }).window = { FileSystemObserver: FakeObserver };
    });

    it("pushes a change to the callback once, however many records arrive together", async () => {
      vi.useFakeTimers();
      const onChange = vi.fn();
      const watch = await watchHandle(directory(), onChange, { debounceMs: 100 });
      expect(watch.mode).toBe("observer");
      emit();
      emit();
      emit();
      expect(onChange).not.toHaveBeenCalled();
      vi.advanceTimersByTime(100);
      expect(onChange).toHaveBeenCalledTimes(1);
      watch.stop();
      expect(disconnect).toHaveBeenCalled();
    });

    it("doesn't call back after stop", async () => {
      vi.useFakeTimers();
      const onChange = vi.fn();
      const watch = await watchHandle(directory(), onChange, { debounceMs: 100 });
      emit();
      watch.stop();
      vi.advanceTimersByTime(500);
      expect(onChange).not.toHaveBeenCalled();
    });

    it("falls back to probe-only when the browser refuses to observe the handle", async () => {
      observe.mockRejectedValueOnce(new Error("unsupported"));
      const watch = await watchHandle(directory(), () => {});
      expect(watch.mode).toBe("probe-only");
    });

    it("doesn't start observing a folder it has no permission to read", async () => {
      const watch = await watchHandle(directory({ permission: "prompt" }), () => {});
      expect(watch.mode).toBe("probe-only");
      expect(observe).not.toHaveBeenCalled();
    });
  });
});
