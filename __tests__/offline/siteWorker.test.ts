// public/sw.js run as a service worker would, in a sandbox with a fake Cache Storage and network, the imported keeping worker included.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const read = (name: string) => fs.readFileSync(path.join(__dirname, "..", "..", "public", name), "utf8");
const ORIGIN = "https://dlway.test";

type Handler = (event: Record<string, unknown>) => void;

function startWorker({ app = true, network = {} as Record<string, string | null>, storage = new Map<string, Map<string, Response>>(), off = false } = {}) {
  const handlers: Record<string, Handler[]> = {};
  const fetched: string[] = [];
  const caches = {
    async has(name: string) { return storage.has(name); },
    async delete(name: string) { return storage.delete(name); },
    async open(name: string) {
      const files = storage.get(name) ?? storage.set(name, new Map()).get(name)!;
      const keyOf = (k: string | Request) => (typeof k === "string" ? k : k.url);
      return {
        async match(k: string | Request) { const hit = files.get(keyOf(k)); return hit?.clone(); },
        async put(k: string | Request, response: Response) { files.set(keyOf(k), response); },
        async delete(k: string | Request) { return files.delete(keyOf(k)); },
        async keys() { return [...files.keys()].map((url) => new Request(url)); },
      };
    },
  };
  const unregistered: boolean[] = [];
  const self = {
    location: new URL(`${ORIGIN}/sw.js${app ? "?app=1" : ""}`),
    addEventListener: (type: string, fn: Handler) => (handlers[type] ??= []).push(fn),
    skipWaiting: () => {},
    clients: { claim: async () => {}, matchAll: async () => [] },
    registration: { unregister: async () => unregistered.push(true) },
  };
  const context = vm.createContext({
    self, caches, Request, Response, URL, Date, JSON, Object, Array, Promise, encodeURIComponent,
    fetch: async (request: Request) => {
      fetched.push(request.url);
      const body = network[request.url];
      if (body === null || body === undefined) throw new TypeError("Failed to fetch");
      return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
    },
    importScripts: (name: string) => vm.runInContext(read(name.replace(/^\//, "")), context),
  });
  vm.runInContext(read("sw.js").replace("const OFF = false;", `const OFF = ${off};`), context);

  const request = async (url: string, init: RequestInit & { mode?: string } = {}) => {
    let answer: Promise<Response> | null = null;
    const { mode, ...rest } = init;
    const req = new Request(url, rest as RequestInit);
    if (mode === "navigate") Object.defineProperty(req, "mode", { value: "navigate" });
    for (const fn of handlers.fetch ?? []) fn({ request: req, respondWith: (p: Promise<Response>) => { if (answer) throw new Error("answered twice"); answer = p; }, waitUntil: () => {} });
    return answer ? await (answer as Promise<Response>) : null;
  };
  const activate = async () => {
    const waits: Promise<unknown>[] = [];
    for (const fn of handlers.activate ?? []) fn({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };
  return { request, activate, fetched, storage, unregistered };
}

describe("the site's service worker", () => {
  it("opens a Studio page from the network, and from the kept copy when the network fails", async () => {
    const network: Record<string, string | null> = { [`${ORIGIN}/studio/datahub`]: "<html>studio</html>" };
    const worker = startWorker({ network });
    expect(await (await worker.request(`${ORIGIN}/studio/datahub`, { mode: "navigate" }))!.text()).toBe("<html>studio</html>");
    network[`${ORIGIN}/studio/datahub`] = null;
    expect(await (await worker.request(`${ORIGIN}/studio/datahub`, { mode: "navigate" }))!.text()).toBe("<html>studio</html>");
    // Another view of the Studio, never opened here, gets the last Studio page (the shell reads its view from the address).
    expect(await (await worker.request(`${ORIGIN}/studio/explorer`, { mode: "navigate" }))!.text()).toBe("<html>studio</html>");
  });

  it("says plainly when the Studio was never opened here", async () => {
    const worker = startWorker();
    const answer = await worker.request(`${ORIGIN}/studio`, { mode: "navigate" });
    expect(answer!.status).toBe(503);
    expect(await answer!.text()).toMatch(/has not been opened on this device/);
  });

  it("keeps build files as they are, and leaves the server's API, other pages and other sites alone", async () => {
    const chunk = `${ORIGIN}/_next/static/chunks/app-1234.js`;
    const network: Record<string, string | null> = { [chunk]: "code" };
    const worker = startWorker({ network });
    expect(await (await worker.request(chunk))!.text()).toBe("code");
    network[chunk] = null;
    expect(await (await worker.request(chunk))!.text()).toBe("code");
    expect(await worker.request(`${ORIGIN}/api/auth/status`)).toBeNull();
    expect(await worker.request(`${ORIGIN}/privacy`, { mode: "navigate" })).toBeNull();
    expect(await worker.request("https://cdn.jsdelivr.net/npm/lodash@4/+esm")).toBeNull();
    expect(await worker.request(`${ORIGIN}/studio?_rsc=abc`)).toBeNull();
    expect(await worker.request(`${ORIGIN}/api/analytics`, { method: "POST", body: "{}" })).toBeNull();
  });

  it("does only the keeping worker's job on the development server, and drops what the Studio copy kept", async () => {
    const storage = new Map([["dlway-shell-v1", new Map<string, Response>()]]);
    const worker = startWorker({ app: false, storage });
    await worker.activate();
    expect(storage.has("dlway-shell-v1")).toBe(false);
    expect(await worker.request(`${ORIGIN}/studio`, { mode: "navigate" })).toBeNull();
    expect(await worker.request(`${ORIGIN}/_next/static/chunks/a.js`)).toBeNull();
  });

  it("leaves Python's and the libraries' files to the keeping worker, which answers them exactly once", async () => {
    const wasm = `${ORIGIN}/runtime-assets/cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.asm.wasm`;
    const worker = startWorker({ network: { [wasm]: "wasm" } });
    // The keeping worker answers (passing it on, since Python is not kept); the Studio copy does not answer it a second time.
    expect(await (await worker.request(wasm))!.text()).toBe("wasm");
    expect(worker.storage.has("dlway-static-v1")).toBe(false);
  });

  it("removes itself and everything it kept when the kill switch is on", async () => {
    const storage = new Map([["dlway-shell-v1", new Map<string, Response>()], ["dlway-static-v1", new Map<string, Response>()]]);
    const worker = startWorker({ storage, off: true });
    await worker.activate();
    expect(storage.size).toBe(0);
    expect(worker.unregistered).toEqual([true]);
    expect(await worker.request(`${ORIGIN}/studio`, { mode: "navigate" })).toBeNull();
  });
});
