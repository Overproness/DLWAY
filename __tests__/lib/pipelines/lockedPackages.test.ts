// Locking a code step's npm packages: the modules a package loads are found by following its imports, each is hashed, the set is saved
// on the device, and a locked run refuses anything that no longer matches — and works with no network once the copy is saved.

import { describe, it, expect } from "vitest";
import {
  entryPath,
  importsOf,
  loadLockedPackages,
  lockPackages,
  lockProblems,
  rewriteImports,
  type LockServices,
  type ModuleStore,
} from "../../../lib/pipelines/code/lockedPackages";

const sha256 = async (text: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return `sha256-${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")}`;
};

/** A CDN with two packages: alpha imports beta. */
const cdnFiles = (): Record<string, string> => ({
  "/npm/alpha@1.0.0/+esm": 'import b from"/npm/beta@2.0.0/+esm";export default{name:"alpha",b};',
  "/npm/beta@2.0.0/+esm": 'export default "beta-value";',
});

function services(files: Record<string, string>, overrides: Partial<LockServices> = {}): { services: LockServices; fetched: string[]; store: Map<string, string>; created: { url: string; text: string }[]; revoked: string[] } {
  const fetched: string[] = [];
  const memory = new Map<string, string>();
  const created: { url: string; text: string }[] = [];
  const revoked: string[] = [];
  const store: ModuleStore = { get: async (path) => memory.get(path) ?? null, put: async (path, text) => void memory.set(path, text) };
  return {
    services: {
      fetchText: async (path) => {
        fetched.push(path);
        if (!(path in files)) throw new Error(`the CDN answered 404 for ${path}`);
        return files[path];
      },
      store,
      createUrl: (text) => {
        const url = `blob:test/${created.length + 1}`;
        created.push({ url, text });
        return url;
      },
      revokeUrl: (url) => void revoked.push(url),
      ...overrides,
    },
    fetched,
    store: memory,
    created,
    revoked,
  };
}

describe("finding and rewiring a module's imports", () => {
  it("finds the /npm/ modules it imports in each form jsDelivr writes, and nothing else", () => {
    const source = [
      'import a from"/npm/a@1.0.0/+esm";',
      "import{x}from '/npm/b@2.0.0/+esm';",
      'import"/npm/c@3.0.0/+esm";',
      'export*from"/npm/d@4.0.0/+esm";',
      'const lazy=()=>import("/npm/e@5.0.0/+esm");',
      'import z from"https://elsewhere.example/z.js";',
      'const text="/npm/not-an-import";',
    ].join("\n");
    expect(importsOf(source).sort()).toEqual(["/npm/a@1.0.0/+esm", "/npm/b@2.0.0/+esm", "/npm/c@3.0.0/+esm", "/npm/d@4.0.0/+esm", "/npm/e@5.0.0/+esm"]);
  });

  it("points each import at the address it is given, keeping the quote style", () => {
    const out = rewriteImports('import a from"/npm/a@1.0.0/+esm";export*from\'/npm/b@2.0.0/+esm\';', (path) => `blob:x${path.length}`);
    expect(out).toBe('import a from"blob:x17";export*from\'blob:x17\';');
  });

  it("the entry of a package is its +esm module at that exact version", () => {
    expect(entryPath("lodash@4.17.21")).toBe("/npm/lodash@4.17.21/+esm");
    expect(entryPath("@scope/pkg@1.0.0")).toBe("/npm/@scope/pkg@1.0.0/+esm");
  });
});

describe("locking", () => {
  it("fetches a package and everything it imports, hashes each, and saves them on the device", async () => {
    const files = cdnFiles();
    const env = services(files);
    const result = await lockPackages(["alpha@1.0.0"], env.services);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(result.lock)).toEqual(["alpha@1.0.0"]);
    expect(result.lock["alpha@1.0.0"]).toEqual({
      "/npm/alpha@1.0.0/+esm": await sha256(files["/npm/alpha@1.0.0/+esm"]),
      "/npm/beta@2.0.0/+esm": await sha256(files["/npm/beta@2.0.0/+esm"]),
    });
    expect(result.files).toBe(2);
    expect([...env.store.keys()].sort()).toEqual(["/npm/alpha@1.0.0/+esm", "/npm/beta@2.0.0/+esm"]);
  });

  it("locks the CDN's current code even when an older copy is saved", async () => {
    const files = cdnFiles();
    const env = services(files);
    env.store.set("/npm/beta@2.0.0/+esm", 'export default "stale";');
    const result = await lockPackages(["alpha@1.0.0"], env.services);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.lock["alpha@1.0.0"]["/npm/beta@2.0.0/+esm"]).toBe(await sha256(files["/npm/beta@2.0.0/+esm"]));
    expect(env.store.get("/npm/beta@2.0.0/+esm")).toBe('export default "beta-value";'); // and replaces it
  });

  it("says what failed when the CDN can't be reached", async () => {
    const env = services({});
    const result = await lockPackages(["alpha@1.0.0"], env.services);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("Couldn't load /npm/alpha@1.0.0/+esm");
  });

  it("gives up on a package that imports more modules than a lock can hold", async () => {
    const files: Record<string, string> = { "/npm/wide@1.0.0/+esm": Array.from({ length: 250 }, (_, i) => `import"/npm/dep${i}@1.0.0/+esm";`).join("") };
    for (let i = 0; i < 250; i++) files[`/npm/dep${i}@1.0.0/+esm`] = "export default 1;";
    const result = await lockPackages(["wide@1.0.0"], services(files).services);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("more than 200 modules");
  });
});

describe("loading locked packages", () => {
  async function locked() {
    const files = cdnFiles();
    const env = services(files);
    const result = await lockPackages(["alpha@1.0.0"], env.services);
    if (!result.ok) throw new Error(result.message);
    return { files, env, lock: result.lock };
  }

  it("wires each module to the address of the ones it imports, dependencies first, and hands back the entry's address", async () => {
    const { lock, files } = await locked();
    const run = services(files);
    const loaded = await loadLockedPackages(["alpha@1.0.0"], lock, run.services);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(run.created).toHaveLength(2);
    // beta (the dependency) is created first; alpha then imports beta's address, not the CDN path
    expect(run.created[0].text).toBe(files["/npm/beta@2.0.0/+esm"]);
    expect(run.created[1].text).toBe(`import b from"${run.created[0].url}";export default{name:"alpha",b};`);
    expect(loaded.loaded.urls).toEqual({ "alpha@1.0.0": run.created[1].url });
    loaded.loaded.dispose();
    expect(run.revoked.sort()).toEqual(run.created.map((c) => c.url).sort());
  });

  it("runs with no network once the copy is saved", async () => {
    const { lock, env } = await locked();
    const offline = services({}, { store: env.services.store }); // the CDN has nothing; the saved copy is the only source
    const loaded = await loadLockedPackages(["alpha@1.0.0"], lock, offline.services);
    expect(loaded.ok).toBe(true);
    expect(offline.fetched).toEqual([]); // nothing was fetched
  });

  it("fetches from the CDN when no copy is saved, verifies it, and saves it for next time", async () => {
    const { lock, files } = await locked();
    const fresh = services(files); // an empty store
    const loaded = await loadLockedPackages(["alpha@1.0.0"], lock, fresh.services);
    expect(loaded.ok).toBe(true);
    expect(fresh.fetched.sort()).toEqual(["/npm/alpha@1.0.0/+esm", "/npm/beta@2.0.0/+esm"]);
    expect(fresh.store.size).toBe(2);
  });

  it("refuses code the CDN serves differently from what was locked, and starts nothing", async () => {
    const { lock, files } = await locked();
    const changed = services({ ...files, "/npm/beta@2.0.0/+esm": 'export default "tampered";' });
    const loaded = await loadLockedPackages(["alpha@1.0.0"], lock, changed.services);
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) expect(loaded.message).toContain("now serves different code");
    expect(changed.created).toEqual([]);
    expect(changed.store.has("/npm/beta@2.0.0/+esm")).toBe(false); // the tampered module was not kept
  });

  it("ignores a saved copy that no longer matches the lock, fetching the real one instead", async () => {
    const { lock, files } = await locked();
    const run = services(files);
    run.store.set("/npm/beta@2.0.0/+esm", 'export default "corrupted";');
    const loaded = await loadLockedPackages(["alpha@1.0.0"], lock, run.services);
    expect(loaded.ok).toBe(true);
    expect(run.fetched).toContain("/npm/beta@2.0.0/+esm"); // the corrupted copy was not used
    expect(run.store.get("/npm/beta@2.0.0/+esm")).toBe(files["/npm/beta@2.0.0/+esm"]);
  });

  it("says the package isn't saved when it is neither saved nor reachable", async () => {
    const { lock } = await locked();
    const loaded = await loadLockedPackages(["alpha@1.0.0"], lock, services({}).services);
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) expect(loaded.message).toContain("isn't saved on this device");
  });

  it("refuses a module the lock doesn't list, and a package the lock doesn't cover", async () => {
    const { lock, files } = await locked();
    const partial = { "alpha@1.0.0": { "/npm/alpha@1.0.0/+esm": lock["alpha@1.0.0"]["/npm/alpha@1.0.0/+esm"] } };
    const unlisted = await loadLockedPackages(["alpha@1.0.0"], partial, services(files).services);
    expect(unlisted.ok).toBe(false);
    if (!unlisted.ok) expect(unlisted.message).toContain("which the lock doesn't list");
    const uncovered = await loadLockedPackages(["gamma@1.0.0"], lock, services(files).services);
    expect(uncovered.ok).toBe(false);
  });

  it("can't load modules that import each other in a loop, and releases what it made", async () => {
    const files = {
      "/npm/loop@1.0.0/+esm": 'import"/npm/loop-b@1.0.0/+esm";export default 1;',
      "/npm/loop-b@1.0.0/+esm": 'import"/npm/loop@1.0.0/+esm";export default 2;',
    };
    const first = services(files);
    const made = await lockPackages(["loop@1.0.0"], first.services);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const run = services(files);
    const loaded = await loadLockedPackages(["loop@1.0.0"], made.lock, run.services);
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) expect(loaded.message).toContain("import each other in a loop");
    expect(run.revoked).toEqual(run.created.map((c) => c.url));
  });

  it("stops when the run is cancelled", async () => {
    const { lock, files } = await locked();
    const controller = new AbortController();
    controller.abort();
    const loaded = await loadLockedPackages(["alpha@1.0.0"], lock, services(files).services, controller.signal);
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) expect(loaded.message).toBe("Cancelled.");
  });
});

describe("lockProblems", () => {
  const lock = { "a@1.0.0": { "/npm/a@1.0.0/+esm": `sha256-${"0".repeat(64)}` } };
  it("is silent when there is no lock, or it covers exactly the packages", () => {
    expect(lockProblems(["a@1.0.0"], undefined)).toEqual([]);
    expect(lockProblems(["a@1.0.0"], lock)).toEqual([]);
  });
  it("names a package the lock doesn't cover and one it covers that the step doesn't list", () => {
    expect(lockProblems(["a@1.0.0", "b@1.0.0"], lock)).toEqual([expect.stringContaining('doesn\'t cover "b@1.0.0"')]);
    expect(lockProblems(["b@1.0.0"], lock).some((p) => p.includes('lists "a@1.0.0"'))).toBe(true);
    expect(lockProblems(undefined, lock)).toEqual([expect.stringContaining('lists "a@1.0.0"')]);
  });
});
