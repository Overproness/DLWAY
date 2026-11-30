// Keeping Python for offline use: what is reported as kept, that only this feature's worker is registered and removed, and that the
// warm-up run happens after the worker is registered. The worker itself (public/dlway-python-cache-sw.js) is checked in a browser.

import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, afterEach, vi } from "vitest";
import { PYTHON_CACHE, PYTHON_SW_URL, keepPythonOffline, pythonOfflineRegistered, pythonOfflineSupported, removeOfflinePython, savedPython } from "../../../lib/pipelines/code/pythonOffline";

interface FakeRegistration {
  scope: string;
  active?: { scriptURL: string };
  unregistered: boolean;
  unregister(): Promise<boolean>;
}

function fakeBrowser(options: { withOtherWorker?: boolean; controlled?: boolean } = {}) {
  const registrations: FakeRegistration[] = [];
  const add = (scriptURL: string) => {
    const reg: FakeRegistration = { scope: "/", active: { scriptURL }, unregistered: false, async unregister() { reg.unregistered = true; return true; } };
    registrations.push(reg);
    return reg;
  };
  if (options.withOtherWorker) add("http://localhost:3000/some-other-worker.js");
  const files = new Map<string, string>();
  const cache = {
    keys: async () => [...files.keys()].map((u) => ({ url: u })),
    match: async (key: { url: string } | string) => {
      const text = files.get(typeof key === "string" ? key : key.url);
      return text === undefined ? undefined : { blob: async () => ({ size: text.length }) };
    },
  };
  let caches: Set<string> | null = new Set();
  const events: string[] = [];
  vi.stubGlobal("navigator", {
    serviceWorker: {
      controller: options.controlled === false ? null : {},
      register: async (url: string) => {
        events.push(`register ${url}`);
        return add(`http://localhost:3000${url}`);
      },
      ready: Promise.resolve({}),
      getRegistrations: async () => registrations,
      addEventListener: () => {},
    },
  });
  vi.stubGlobal("caches", {
    has: async (name: string) => !!caches?.has(name),
    open: async (name: string) => {
      caches?.add(name);
      return cache;
    },
    delete: async (name: string) => {
      const had = !!caches?.delete(name);
      if (had) files.clear();
      return had;
    },
  });
  void caches;
  return { registrations, files, events, markCacheExists: () => caches?.add(PYTHON_CACHE) };
}

afterEach(() => vi.unstubAllGlobals());

describe("what is kept", () => {
  it("counts the files and their bytes, and says nothing is kept when there is no copy", async () => {
    const browser = fakeBrowser();
    expect(await savedPython()).toEqual({ files: 0, bytes: 0 });
    browser.markCacheExists();
    browser.files.set("https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js", "x".repeat(100));
    browser.files.set("https://files.pythonhosted.org/packages/a/b/tabulate.whl", "y".repeat(40));
    expect(await savedPython()).toEqual({ files: 2, bytes: 140 });
  });

  it("is unsupported where there are no service workers", () => {
    vi.stubGlobal("navigator", {});
    expect(pythonOfflineSupported()).toBe(false);
  });
});

describe("keeping and removing", () => {
  it("registers the worker, runs the warm-up only afterwards, and reports what the run left kept", async () => {
    const browser = fakeBrowser();
    const order: string[] = [];
    const saved = await keepPythonOffline(async () => {
      order.push(`warm after ${browser.events.join(",")}`);
      browser.markCacheExists();
      browser.files.set("https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.asm.wasm", "w".repeat(2000));
    });
    expect(order).toEqual([`warm after register ${PYTHON_SW_URL}`]);
    expect(saved).toEqual({ files: 1, bytes: 2000 });
    expect(await pythonOfflineRegistered()).toBe(true);
  });

  it("does not report a copy when the warm-up run fails, and leaves the failure to be shown", async () => {
    fakeBrowser();
    await expect(keepPythonOffline(async () => { throw new Error("The Python runtime couldn't start."); })).rejects.toThrow("couldn't start");
  });

  it("removes its own worker and its copy, and leaves any other worker alone", async () => {
    const browser = fakeBrowser({ withOtherWorker: true });
    await keepPythonOffline(async () => {
      browser.markCacheExists();
      browser.files.set("https://pypi.org/simple/tabulate/", "index");
    });
    expect(browser.registrations).toHaveLength(2);
    await removeOfflinePython();
    const ours = browser.registrations.find((r) => r.active?.scriptURL.endsWith(PYTHON_SW_URL))!;
    const other = browser.registrations.find((r) => r.active?.scriptURL.endsWith("some-other-worker.js"))!;
    expect(ours.unregistered).toBe(true);
    expect(other.unregistered).toBe(false);
    expect(await savedPython()).toEqual({ files: 0, bytes: 0 });
  });

  it("keeps its worker registered while it still serves the Studio's kept libraries", async () => {
    const browser = fakeBrowser();
    await keepPythonOffline(async () => { browser.markCacheExists(); });
    const has = globalThis.caches.has.bind(globalThis.caches);
    vi.stubGlobal("caches", { ...globalThis.caches, has: async (name: string) => name === "dlway-runtime-v1" || has(name) });
    await removeOfflinePython();
    expect(browser.registrations[0].unregistered).toBe(false);
  });

  it("says why a browser that can't do this can't", async () => {
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("caches", undefined);
    await expect(keepPythonOffline(async () => {})).rejects.toThrow("service workers");
    expect(await pythonOfflineRegistered()).toBe(false);
  });
});

describe("the worker file", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "..", "public", "dlway-python-cache-sw.js"), "utf8");

  it("answers only for Pyodide's files and the PyPI index and wheels, on the version the app loads", () => {
    const listed = [...source.slice(source.indexOf("const KEPT = [")).split("];")[0].matchAll(/^\s+\/(.+)\/,$/gm)].map((m) => m[1]);
    expect(listed).toEqual(["^https:\\/\\/cdn\\.jsdelivr\\.net\\/pyodide\\/v0\\.26\\.4\\/full\\/", "^https:\\/\\/pypi\\.org\\/simple\\/", "^https:\\/\\/files\\.pythonhosted\\.org\\/packages\\/"]);
    // the app loads exactly the runtime the worker keeps
    expect(fs.readFileSync(path.join(__dirname, "..", "..", "..", "public", "pyodide-worker.js"), "utf8")).toContain("cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js");
  });

  it("leaves other requests alone: it only answers GETs it recognises, and never calls respondWith otherwise", () => {
    expect(source).toContain('if (request.method !== "GET") return;');
    expect(source).toContain("if (!KEPT.some((pattern) => pattern.test(request.url))) return;");
    // one for the Studio's libraries, one for Python
    expect(source.match(/respondWith/g)).toHaveLength(2);
    expect(source).toContain(PYTHON_CACHE);
  });
});
