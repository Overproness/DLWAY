import { afterEach, beforeEach, expect, it, vi } from "vitest";

const token = () => `x.${Buffer.from(JSON.stringify({ sub: "ada", email: "ada@example.com", name: "Ada", exp: Date.now() / 1000 + 900 })).toString("base64url")}.x`;
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("window", { dispatchEvent() {} });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("keeps identity on a network failure and automatically recovers", async () => {
  const { useAccountStore: store } = await import("@/lib/account-store");
  const fetcher = vi.fn().mockResolvedValue(json({ accessToken: token(), expiresAt: Date.now() + 900000 }));
  vi.stubGlobal("fetch", fetcher);
  await store.getState().rehydrate();
  expect(store.getState().sessionStatus).toBe("authenticated");
  fetcher.mockRejectedValue(new TypeError("Network unavailable"));
  await store.getState().rehydrate();
  expect(store.getState().user?.id).toBe("ada");
  expect(store.getState().sessionStatus).toBe("unavailable");
  fetcher.mockImplementation(async () => json({ accessToken: token(), expiresAt: Date.now() + 900000 }));
  await vi.advanceTimersByTimeAsync(10000);
  expect(store.getState().sessionStatus).toBe("authenticated");
});

it("distinguishes a first-load server outage from a confirmed sign-out", async () => {
  const { useAccountStore: store } = await import("@/lib/account-store");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error: "Server unavailable" }, 503)));
  await store.getState().rehydrate();
  expect(store.getState().sessionStatus).toBe("unavailable");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error: "Expired" }, 401)));
  await store.getState().rehydrate();
  expect(store.getState().sessionStatus).toBe("unauthenticated");
  expect(store.getState().profile).toBeNull();
});

it("never returns an expired access token after a failed refresh", async () => {
  const { useAccountStore: store } = await import("@/lib/account-store");
  store.setState({ accessToken: token(), expiresAt: Date.now() - 1 });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Offline")));
  expect(await store.getState().getValidToken()).toBeNull();
});

it("does not let a late refresh restore a signed-out session", async () => {
  const { useAccountStore: store } = await import("@/lib/account-store");
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn((url: string) => url.endsWith("/refresh") ? new Promise<Response>((resolve) => { finish = resolve; }) : Promise.resolve(json({ ok: true }))));
  const pending = store.getState().rehydrate();
  await store.getState().signOut();
  finish(json({ accessToken: token(), expiresAt: Date.now() + 900000 }));
  await pending;
  expect(store.getState().user).toBeNull();
  expect(store.getState().sessionStatus).toBe("unauthenticated");
});

it("keeps a verified user signed in when account details fail to load", async () => {
  const { useAccountStore: store } = await import("@/lib/account-store");
  store.setState({ user: { id: "ada", name: "Ada", email: "ada@example.com" }, accessToken: token(), expiresAt: Date.now() + 900000, sessionStatus: "authenticated", rehydrated: true });
  let reject!: (error: Error) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((_resolve, fail) => { reject = fail; })));
  const pending = store.getState().fetchProfile();
  await Promise.resolve();
  expect(store.getState().profileError).toBeNull();
  expect(store.getState().sessionStatus).toBe("authenticated");
  reject(new TypeError("Network unavailable"));
  await pending;
  expect(store.getState().profileError).toBeTruthy();
  expect(store.getState().user?.id).toBe("ada");
  expect(store.getState().sessionStatus).toBe("authenticated");
});
