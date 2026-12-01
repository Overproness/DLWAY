// @vitest-environment jsdom
// The site's worker follows the person's choice: nothing for the Studio unless "Open the Studio without a connection" is on.
import { afterEach, describe, expect, it, vi } from "vitest";

type Reg = { active: { scriptURL: string }; unregistered: boolean; unregister: () => Promise<boolean> };

function fakeBrowser(registered: string[], cacheNames: string[]) {
  const registrations: Reg[] = registered.map((script) => {
    const reg: Reg = { active: { scriptURL: `https://dlway.test${script}` }, unregistered: false, unregister: async () => (reg.unregistered = true) };
    return reg;
  });
  const registeredNow: string[] = [];
  const caches = new Set(cacheNames);
  vi.stubGlobal("navigator", {
    serviceWorker: {
      getRegistrations: async () => registrations,
      register: async (url: string) => { registeredNow.push(url); return {}; },
      ready: Promise.resolve({ active: { postMessage: () => {} } }),
    },
  });
  vi.stubGlobal("caches", { has: async (n: string) => caches.has(n), delete: async (n: string) => caches.delete(n), keys: async () => [...caches] });
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  return { registrations, registeredNow, caches };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
  localStorage.clear();
});

async function load(production: boolean) {
  vi.stubEnv("NODE_ENV", production ? "production" : "test");
  return import("@/lib/net/serviceWorker");
}

describe("the site's worker and the choice to open without a connection", () => {
  it("registers nothing for the Studio while it is off", async () => {
    const browser = fakeBrowser([], []);
    const { syncSiteWorker, siteWorkerUrl } = await load(true);
    await syncSiteWorker();
    expect(browser.registeredNow).toEqual([]);
    expect(siteWorkerUrl()).toBe("/sw.js");
  });

  it("keeps the Studio once it is switched on, in a production build", async () => {
    const browser = fakeBrowser([], []);
    localStorage.setItem("dlway:offline-studio", "on");
    const { syncSiteWorker } = await load(true);
    await syncSiteWorker();
    expect(browser.registeredNow).toEqual(["/sw.js?app=1"]);
  });

  it("never keeps the Studio on a development server, whatever the choice", async () => {
    const browser = fakeBrowser([], []);
    localStorage.setItem("dlway:offline-studio", "on");
    const { syncSiteWorker } = await load(false);
    await syncSiteWorker();
    expect(browser.registeredNow).toEqual([]);
  });

  it("removes a worker that kept the Studio, with what it kept, once switched off", async () => {
    const browser = fakeBrowser(["/sw.js?app=1"], ["dlway-shell-v1", "dlway-static-v1", "dlway-files-v1"]);
    const { syncSiteWorker } = await load(true);
    await syncSiteWorker();
    expect(browser.registrations[0].unregistered).toBe(true);
    expect([...browser.caches]).toEqual([]);
  });

  it("keeps the worker for Python when Python is kept, without the Studio copy", async () => {
    const browser = fakeBrowser(["/sw.js?app=1"], ["dlway-python-v1", "dlway-static-v1"]);
    const { syncSiteWorker } = await load(true);
    await syncSiteWorker();
    expect(browser.registrations[0].unregistered).toBe(false);
    expect(browser.registeredNow).toEqual(["/sw.js"]);
    expect([...browser.caches]).toEqual(["dlway-python-v1"]);
  });
});
