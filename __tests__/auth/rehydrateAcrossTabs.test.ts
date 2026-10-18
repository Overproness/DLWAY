// The server expires the refresh cookie when it rejects a token for good (see staleRefreshCookie.test.ts). Refresh tokens rotate, so with two tabs loading together
// both send the same cookie, one wins, and the other is told "already used" — which would then expire the cookie the winner just received and sign the user out in
// every tab. rehydrate() therefore takes a lock shared by all tabs so they refresh one after another, the second carrying the cookie the first just got.
//
// Two "tabs" here are two fresh copies of the store module (each has its own in-module dedupe, as in a real browser) sharing one cookie jar, one fake server and one
// Web Locks shim.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { installWebLocksShim, uninstallWebLocksShim } from "../helpers/webLocksShim";

type Store = typeof import("@/lib/account-store").useAccountStore;

const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const accessToken = () => `${b64url({ alg: "HS256" })}.${b64url({ sub: "u1", email: "ada@example.com", name: "Ada", exp: Math.floor(Date.now() / 1000) + 900 })}.sig`;

/** A cookie jar and a server that rotates refresh tokens and expires the cookie on a rejected one, like the real routes. */
function fakeServer() {
  const jar = { token: "t0" as string | null };
  const live = new Set(["t0"]);
  let issued = 0;
  const latency = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const sent = jar.token; // the browser attaches the cookie as the request leaves
      await latency();
      const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

      if (url === "/api/auth/status") {
        if (sent && !live.has(sent)) jar.token = null;
        return json({ authenticated: !!sent && live.has(sent) });
      }
      if (url === "/api/auth/refresh") {
        if (!sent || !live.has(sent)) {
          jar.token = null;
          return json({ error: "Refresh token already used." }, 401);
        }
        live.delete(sent);
        const next = `t${++issued}`;
        live.add(next);
        jar.token = next;
        return json({ accessToken: accessToken(), expiresAt: Date.now() + 900_000 });
      }
      return json({}, 404); // /api/user/me — the profile isn't what this is about
    }),
  );
  return { jar, live };
}

async function openTab(): Promise<Store> {
  vi.resetModules(); // a new tab: its own module state
  return (await import("@/lib/account-store")).useAccountStore;
}

beforeEach(() => {
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});
afterEach(() => {
  vi.unstubAllGlobals();
  uninstallWebLocksShim();
});

describe("two tabs rehydrating at the same moment", () => {
  it("both end up signed in, and the browser keeps a live refresh cookie", async () => {
    installWebLocksShim();
    const server = fakeServer();
    const tabA = await openTab();
    const tabB = await openTab();

    await Promise.all([tabA.getState().rehydrate(), tabB.getState().rehydrate()]);

    expect(tabA.getState().user?.email).toBe("ada@example.com");
    expect(tabB.getState().user?.email).toBe("ada@example.com");
    expect(server.jar.token).not.toBeNull();
    expect(server.live.has(server.jar.token!)).toBe(true);
  });

  it("without Web Locks the loser signs the winner out too — the hazard the lock exists for", async () => {
    uninstallWebLocksShim(); // a browser without navigator.locks: rehydrate still works, it just can't take turns
    const server = fakeServer();
    const tabA = await openTab();
    const tabB = await openTab();

    await Promise.all([tabA.getState().rehydrate(), tabB.getState().rehydrate()]);

    expect(server.jar.token).toBeNull();
  });

  it("one tab is unaffected by the other being absent: a single tab refreshes normally", async () => {
    installWebLocksShim();
    const server = fakeServer();
    const tab = await openTab();

    await tab.getState().rehydrate();

    expect(tab.getState().user?.email).toBe("ada@example.com");
    expect(tab.getState().rehydrated).toBe(true);
    expect(server.live.has(server.jar.token!)).toBe(true);
  });

  it("a dead cookie leaves the tab signed out and ready to sign in, with the cookie gone", async () => {
    installWebLocksShim();
    const server = fakeServer();
    server.live.clear(); // the row was rotated away or revoked: the cookie is dead
    const tab = await openTab();

    await tab.getState().rehydrate();

    expect(tab.getState().user).toBeNull();
    expect(tab.getState().rehydrated).toBe(true);
    expect(server.jar.token).toBeNull(); // so proxy.ts stops bouncing /login to /studio
  });
});
