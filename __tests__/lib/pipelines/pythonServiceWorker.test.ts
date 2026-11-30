// public/dlway-python-cache-sw.js, run as a service worker would: loaded into a sandbox with a fake Cache Storage and fake network.
// What matters: it answers only for its three kinds of file, keeps what it fetches, and — while a locked run is going — refuses every
// such file outside the lock (and never goes to the network for one that is covered but missing), with that state surviving the
// worker being stopped and expiring on its own.

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, it, expect } from "vitest";

const source = fs.readFileSync(path.join(__dirname, "..", "..", "..", "public", "dlway-python-cache-sw.js"), "utf8");

const RUNTIME = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.asm.wasm";
const NUMPY = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/numpy-1.26.4-cp312-cp312-pyodide_2024_0_wasm32.whl";
const WHEEL = "https://files.pythonhosted.org/packages/40/44/tabulate-0.9.0-py3-none-any.whl";
const INDEX = "https://pypi.org/simple/tabulate/";

type Handler = (event: Record<string, unknown>) => void;

/** Loads the worker. `network` answers what it asks the network for; `storage` outlives a restart of the worker. */
function startWorker(storage = new Map<string, Map<string, string>>([["dlway-python-v1", new Map()]]), network: Record<string, string> = {}) {
  const fetched: string[] = [];
  const handlers: Record<string, Handler> = {};
  const caches = {
    async has(name: string) {
      return storage.has(name);
    },
    async open(name: string) {
      const files = storage.get(name) ?? storage.set(name, new Map()).get(name)!;
      return {
        async match(key: string | { url: string }) {
          const text = files.get(typeof key === "string" ? key : key.url);
          return text === undefined ? undefined : new Response(text);
        },
        async put(key: string | { url: string }, response: Response) {
          files.set(typeof key === "string" ? key : key.url, await response.text());
        },
        async delete(key: string) {
          return files.delete(key);
        },
      };
    },
  };
  const self = { addEventListener: (type: string, fn: Handler) => (handlers[type] = fn), skipWaiting: () => {}, clients: { claim: async () => {} } };
  const context = vm.createContext({
    self,
    caches,
    Request,
    Response,
    Date,
    JSON,
    Object,
    Array,
    Promise,
    encodeURIComponent,
    fetch: async (request: Request) => {
      fetched.push(request.url);
      const text = network[request.url];
      return text === undefined ? new Response("not found", { status: 404 }) : new Response(text, { status: 200 });
    },
  });
  vm.runInContext(source, context);

  /** Sends a request through the worker: null when it left the request alone, else its answer. */
  const request = async (url: string, init: RequestInit = {}) => {
    let answer: Promise<Response> | null = null;
    handlers.fetch({ request: new Request(url, init), respondWith: (p: Promise<Response>) => (answer = p) });
    return answer ? await (answer as Promise<Response>) : null;
  };
  /** Posts a message the way the page does, resolving with the worker's acknowledgement. */
  const message = async (data: Record<string, unknown>) => {
    let acknowledged: unknown = null;
    const waits: Promise<unknown>[] = [];
    handlers.message({ data, ports: [{ postMessage: (body: unknown) => (acknowledged = body) }], waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    return acknowledged;
  };
  return { request, message, fetched, storage, restart: () => startWorker(storage, network) };
}

describe("what the worker answers for", () => {
  it("leaves every other request alone: other hosts, other paths on these hosts, other versions of Pyodide, and anything but a GET", async () => {
    const w = startWorker();
    for (const url of ["https://example.com/a.js", "https://cdn.jsdelivr.net/npm/lodash@4.17.21/+esm", "https://cdn.jsdelivr.net/pyodide/v0.25.0/full/pyodide.js", "https://pypi.org/project/tabulate/", "https://files.pythonhosted.org/other/x", "http://localhost:3000/studio"]) {
      expect(await w.request(url), url).toBeNull();
    }
    expect(await w.request(RUNTIME, { method: "POST", body: "x" })).toBeNull();
    expect(w.fetched).toEqual([]);
  });

  it("fetches a file the first time, keeps it, and answers from the copy after that", async () => {
    const w = startWorker(undefined, { [RUNTIME]: "wasm", [WHEEL]: "wheel", [INDEX]: "index" });
    for (const url of [RUNTIME, WHEEL, INDEX]) {
      expect(await (await w.request(url))!.text()).toBe({ [RUNTIME]: "wasm", [WHEEL]: "wheel", [INDEX]: "index" }[url]);
      expect(await (await w.request(url))!.text()).toBeTruthy();
    }
    expect(w.fetched).toEqual([RUNTIME, WHEEL, INDEX]); // once each
    expect([...w.storage.get("dlway-python-v1")!.keys()]).toEqual([RUNTIME, WHEEL, INDEX]);
  });

  it("keeps the JSON and the HTML form of an index page as two different files", async () => {
    const w = startWorker(undefined, { [INDEX]: "body" });
    await w.request(INDEX, { headers: { accept: "application/vnd.pypi.simple.v1+json" } });
    await w.request(INDEX, { headers: { accept: "text/html" } });
    await w.request(INDEX, { headers: { accept: "application/vnd.pypi.simple.v1+json" } });
    expect(w.fetched).toHaveLength(2);
    expect([...w.storage.get("dlway-python-v1")!.keys()].sort()).toEqual([`${INDEX}?__accept=application%2Fvnd.pypi.simple.v1%2Bjson`, `${INDEX}?__accept=text%2Fhtml`].sort());
  });

  it("does not keep an answer that was an error", async () => {
    const w = startWorker();
    const answer = await w.request(WHEEL);
    expect(answer!.status).toBe(404);
    expect(w.storage.get("dlway-python-v1")?.size ?? 0).toBe(0);
  });
});

describe("the Studio's libraries", () => {
  const TFJS = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js";
  const MONACO = "https://cdn.jsdelivr.net/npm/monaco-editor@0.55.1/min/vs/loader.js";
  const OTHER = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.21.0/dist/tf.min.js";

  it("are passed through, and not kept, until keeping has been asked for", async () => {
    const w = startWorker(undefined, { [TFJS]: "tf" });
    expect(await (await w.request(TFJS))!.text()).toBe("tf");
    expect(await (await w.request(TFJS))!.text()).toBe("tf");
    expect(w.fetched).toEqual([TFJS, TFJS]);
    expect(w.storage.has("dlway-runtime-v1")).toBe(false);
  });

  it("are kept on first use and served from the copy once the cache exists; other versions are left alone", async () => {
    const storage = new Map([["dlway-runtime-v1", new Map<string, string>()]]);
    const w = startWorker(storage, { [TFJS]: "tf", [MONACO]: "monaco" });
    for (const url of [TFJS, MONACO, TFJS, MONACO]) expect((await w.request(url))!.status).toBe(200);
    expect(w.fetched).toEqual([TFJS, MONACO]);
    expect([...storage.get("dlway-runtime-v1")!.keys()]).toEqual([TFJS, MONACO]);
    expect(await w.request(OTHER)).toBeNull();
  });

  it("are not refused by a locked Python run", async () => {
    const storage = new Map([["dlway-runtime-v1", new Map([[TFJS, "tf"]])]]);
    const w = startWorker(storage);
    await w.message({ type: "strict", id: "run-1", keys: [RUNTIME], until: Date.now() + 60_000 });
    expect(await (await w.request(TFJS))!.text()).toBe("tf");
  });
});

describe("while a locked run is going", () => {
  it("answers the files the lock covers, refuses everything else of its kind without asking the network, and says why", async () => {
    const w = startWorker(undefined, { [RUNTIME]: "wasm", [NUMPY]: "numpy", [WHEEL]: "wheel" });
    await w.request(RUNTIME);
    await w.request(WHEEL);
    await w.request(NUMPY); // kept before the lock, but not covered by it
    w.fetched.length = 0;

    expect(await w.message({ type: "strict", id: "run-1", keys: [RUNTIME, WHEEL], until: Date.now() + 60_000 })).toEqual({ ok: true });
    expect(await (await w.request(RUNTIME))!.text()).toBe("wasm");
    expect(await (await w.request(WHEEL))!.text()).toBe("wheel");

    const refused = (await w.request(NUMPY))!; // a Pyodide package that wasn't locked
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain("Not in the lock");
    expect(await (await w.request(INDEX))!.status).toBe(403);
    expect(w.fetched).toEqual([]); // never went to the network
    // requests the worker doesn't handle are unaffected
    expect(await w.request("https://example.com/x.js")).toBeNull();
  });

  it("does not fetch a covered file that has gone from the copy", async () => {
    const w = startWorker(undefined, { [WHEEL]: "wheel" });
    await w.message({ type: "strict", id: "run-1", keys: [WHEEL], until: Date.now() + 60_000 });
    const answer = (await w.request(WHEEL))!; // covered by the lock, but never kept
    expect(answer.status).toBe(403);
    expect(await answer.text()).toContain("no longer kept");
    expect(w.fetched).toEqual([]);
  });

  it("goes back to normal when the run ends, and keeps no state once nobody is locked", async () => {
    const w = startWorker(undefined, { [NUMPY]: "numpy" });
    await w.message({ type: "strict", id: "run-1", keys: [RUNTIME], until: Date.now() + 60_000 });
    expect((await w.request(NUMPY))!.status).toBe(403);
    expect(await w.message({ type: "strict-end", id: "run-1" })).toEqual({ ok: true });
    expect(await (await w.request(NUMPY))!.text()).toBe("numpy");
    expect(w.storage.get("dlway-python-state-v1")?.size ?? 0).toBe(0);
  });

  it("is still strict after the browser stops and restarts the worker, because the state is in Cache Storage", async () => {
    const first = startWorker(undefined, { [NUMPY]: "numpy" });
    await first.message({ type: "strict", id: "run-1", keys: [RUNTIME], until: Date.now() + 60_000 });
    const second = first.restart();
    expect((await second.request(NUMPY))!.status).toBe(403);
    expect(second.fetched).toEqual([]);
  });

  it("lets go by itself once the lock expires, so a page that crashed mid-run can't block Python for good", async () => {
    const w = startWorker(undefined, { [NUMPY]: "numpy" });
    await w.message({ type: "strict", id: "crashed", keys: [RUNTIME], until: Date.now() - 1 });
    expect(await (await w.request(NUMPY))!.text()).toBe("numpy");
  });

  it("allows what any of the locked runs covers, and ending one leaves the other in force", async () => {
    const w = startWorker(undefined, { [RUNTIME]: "wasm", [WHEEL]: "wheel", [NUMPY]: "numpy" });
    await w.request(RUNTIME);
    await w.request(WHEEL);
    await w.message({ type: "strict", id: "a", keys: [RUNTIME], until: Date.now() + 60_000 });
    await w.message({ type: "strict", id: "b", keys: [WHEEL], until: Date.now() + 60_000 });
    expect((await w.request(RUNTIME))!.status).toBe(200);
    expect((await w.request(WHEEL))!.status).toBe(200);
    await w.message({ type: "strict-end", id: "a" });
    expect((await w.request(RUNTIME))!.status).toBe(403);
    expect((await w.request(WHEEL))!.status).toBe(200);
  });

  it("ignores messages that aren't the two it understands, or are malformed", async () => {
    const w = startWorker(undefined, { [NUMPY]: "numpy" });
    await w.message({ type: "strict", id: 5, keys: [RUNTIME], until: 1 });
    await w.message({ type: "strict", id: "x", keys: "no", until: 1 });
    await w.message({ type: "something-else" });
    expect((await w.request(NUMPY))!.status).toBe(200); // nothing became strict
  });
});

describe("the keeping worker when Python is not kept", () => {
  it("passes Python's files on without keeping them (it is also the site's worker, registered for everyone)", async () => {
    const storage = new Map<string, Map<string, string>>();
    const worker = startWorker(storage, { [RUNTIME]: "wasm" });
    const answer = await worker.request(RUNTIME);
    expect(await answer!.text()).toBe("wasm");
    expect(storage.has("dlway-python-v1")).toBe(false);
  });
});
