// @vitest-environment jsdom
// Signing in to Dropbox and keeping the sign-in: the window that opens, the one-time code that comes back on a channel, the swap for tokens (PKCE, no secret), a sign-in that renews itself,
// one that is forgotten after 30 days, and disconnecting. The window and the channel are stood in for; the token address, the account store (over fake IndexedDB) and the API are real.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { webcrypto } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeDropbox } from "../helpers/fakeDropbox";

const ID = "dropbox:dbid:AAA111";
const DAY = 24 * 60 * 60 * 1000;

async function fresh() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DROPBOX_APP_KEY", "app-key-123");
  if (!globalThis.crypto?.subtle) vi.stubGlobal("crypto", webcrypto);
  const auth = await import("@/lib/cloudDrive/dropbox/auth");
  const accounts = await import("@/lib/cloudDrive/accounts");
  return { auth, accounts };
}
type Env = Awaited<ReturnType<typeof fresh>>;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function fakeWindow() {
  const popup = { closed: false, close: vi.fn(() => void (popup.closed = true)), location: { href: "" } };
  const channel: { onmessage: ((event: { data: unknown }) => void) | null; close: () => void } = { onmessage: null, close: vi.fn() };
  return { popup, channel, deps: { openWindow: () => popup, createChannel: () => channel, pollMs: 5, graceMs: 20 } };
}

async function until(done: () => boolean, what: string) {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(done(), what).toBe(true);
}

/** Starts a sign-in and answers it as Dropbox's page would. Returns what the window was sent to, and the promise of the account. */
async function signIn(env: Env, dropbox: FakeDropbox, options: Parameters<Env["auth"]["signInDropbox"]>[0], answer: (state: string) => Record<string, unknown> | null = (state) => ({ type: "dlway-dropbox-answer", state, code: dropbox.code })) {
  const w = fakeWindow();
  const signing = env.auth.signInDropbox(options, { ...w.deps, fetchImpl: dropbox.fetch });
  signing.catch(() => {});
  await until(() => w.popup.location.href !== "", "the window to be sent to Dropbox");
  const url = new URL(w.popup.location.href);
  const state = url.searchParams.get("state")!;
  const reply = answer(state);
  if (reply) w.channel.onmessage?.({ data: reply });
  return { w, url, state, signing };
}

describe("signing in to Dropbox", () => {
  it("opens Dropbox's own page with a PKCE challenge, takes the one-time code from the channel, and swaps it for tokens without a secret", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    const { w, url, signing } = await signIn(env, dropbox, { remember: true });
    const account = await signing;

    expect(url.origin + url.pathname).toBe("https://www.dropbox.com/oauth2/authorize");
    expect(Object.fromEntries(["client_id", "response_type", "token_access_type", "code_challenge_method", "redirect_uri"].map((k) => [k, url.searchParams.get(k)]))).toEqual({
      client_id: "app-key-123",
      response_type: "code",
      token_access_type: "offline",
      code_challenge_method: "S256",
      redirect_uri: `${window.location.origin}/oauth/callback/dropbox`,
    });
    expect(url.searchParams.get("scope")!.split(" ").sort()).toEqual(["account_info.read", "files.content.read", "files.metadata.read"]);
    expect(url.searchParams.get("force_reauthentication")).toBeNull();

    // the verifier that went to the token address is the one the challenge was made from, and there is no secret
    const form = dropbox.lastTokenRequest!;
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(await env.auth.challengeFor(form.get("code_verifier")!)).toBe(url.searchParams.get("code_challenge"));
    expect(form.get("code_verifier")!.length).toBeGreaterThanOrEqual(43);
    expect(form.get("client_id")).toBe("app-key-123");
    expect(form.get("redirect_uri")).toBe(`${window.location.origin}/oauth/callback/dropbox`);
    expect(form.has("client_secret")).toBe(false);

    expect(account).toMatchObject({ id: ID, provider: "dropbox", label: "a@example.com", providerUserId: "dbid:AAA111", remember: true });
    const token = await env.accounts.getDriveToken(ID);
    expect(token).toMatchObject({ token: dropbox.token, refreshToken: dropbox.refreshToken });
    expect(token!.refreshUntil!).toBeGreaterThan(Date.now() + 29 * DAY);
    expect(token!.expiresAt).toBeGreaterThan(Date.now() + 3 * 60 * 60 * 1000);
    // no token in the list of accounts, which is what screens read
    expect(JSON.stringify(await env.accounts.listDriveAccounts())).not.toMatch(/REFRESH|sl\./);
    expect(w.popup.close).toHaveBeenCalled();
  });

  it("makes a new verifier and state for every sign-in", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    const one = await signIn(env, dropbox, { remember: true });
    await one.signing;
    const two = await signIn(env, dropbox, { remember: true });
    await two.signing;
    expect(one.state).not.toBe(two.state);
    expect(one.url.searchParams.get("code_challenge")).not.toBe(two.url.searchParams.get("code_challenge"));
  });

  it("asks Dropbox to show its sign-in again when another account is being added", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    const { url, signing } = await signIn(env, dropbox, { remember: true, addAnother: true });
    await signing;
    expect(url.searchParams.get("force_reauthentication")).toBe("true");
  });

  it("ignores an answer meant for another sign-in and waits for its own", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    const w = fakeWindow();
    const signing = env.auth.signInDropbox({ remember: true }, { ...w.deps, fetchImpl: dropbox.fetch });
    await until(() => w.popup.location.href !== "", "the window");
    const state = new URL(w.popup.location.href).searchParams.get("state")!;
    w.channel.onmessage?.({ data: { type: "dlway-dropbox-answer", state: "SOMEONE-ELSES-STATE-0123456789", code: "stolen" } });
    w.channel.onmessage?.({ data: "not an answer" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(dropbox.lastTokenRequest).toBeNull();
    w.channel.onmessage?.({ data: { type: "dlway-dropbox-answer", state, code: dropbox.code } });
    await expect(signing).resolves.toMatchObject({ id: ID });
  });

  it("keeps a sign-in that isn't remembered out of storage", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    const { signing } = await signIn(env, dropbox, { remember: false });
    expect(await signing).toMatchObject({ remember: false });
    expect(await env.accounts.getDriveToken(ID)).toMatchObject({ refreshToken: dropbox.refreshToken });
    expect((await env.accounts.getDriveToken(ID))!.refreshUntil).toBeUndefined();
    // a new page, over the same disk: nothing of it was written there
    vi.resetModules();
    const reopened = await import("@/lib/cloudDrive/accounts");
    expect(await reopened.getDriveToken(ID)).toBeNull();
    expect(await reopened.listDriveAccounts()).toEqual([]);
  });

  it("says so when the browser blocks the window, without waiting", async () => {
    const env = await fresh();
    await expect(env.auth.signInDropbox({ remember: true }, { openWindow: () => null })).rejects.toMatchObject({ kind: "popup-blocked" });
  });

  it("is cancelled when the person says no, or closes the window", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    const denied = await signIn(env, dropbox, { remember: true }, (state) => ({ type: "dlway-dropbox-answer", state, error: "access_denied" }));
    await expect(denied.signing).rejects.toMatchObject({ kind: "cancelled" });
    expect(denied.w.popup.close).toHaveBeenCalled();

    const closed = await signIn(env, dropbox, { remember: true }, () => null);
    closed.w.popup.closed = true;
    await expect(closed.signing).rejects.toMatchObject({ kind: "cancelled" });
    expect(dropbox.lastTokenRequest).toBeNull();
  });

  it("stops waiting for a window nobody finishes", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    const w = fakeWindow();
    const signing = env.auth.signInDropbox({ remember: true }, { ...w.deps, fetchImpl: dropbox.fetch, timeoutMs: 40 });
    await expect(signing).rejects.toMatchObject({ kind: "cancelled", message: expect.stringMatching(/too long/) });
    expect(w.popup.close).toHaveBeenCalled();
  });

  it("refuses a sign-in that was not given the permissions to read files, and takes back what it was given", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    dropbox.grantedScope = "account_info.read";
    const { signing } = await signIn(env, dropbox, { remember: true });
    await expect(signing).rejects.toMatchObject({ kind: "consent" });
    expect(dropbox.revoked).toHaveLength(1);
    expect(await env.accounts.listDriveAccounts()).toEqual([]);
  });

  it("refuses a different account than the one that was needed, keeps nothing of it, and takes it back", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    const { signing } = await signIn(env, dropbox, { remember: true, expectAccountId: "dropbox:dbid:SOMEONE-ELSE" });
    await expect(signing).rejects.toMatchObject({ kind: "auth", reauth: { provider: "dropbox", accountId: "dropbox:dbid:SOMEONE-ELSE" } });
    expect(dropbox.revoked).toHaveLength(1);
    expect(await env.accounts.getDriveToken(ID)).toBeNull();
  });

  it("is not available when the app is not set up", async () => {
    const env = await fresh();
    vi.stubEnv("NEXT_PUBLIC_DROPBOX_APP_KEY", "");
    await expect(env.auth.signInDropbox({ remember: true }, { openWindow: () => fakeWindow().popup })).rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("PKCE", () => {
  it("makes the challenge RFC 7636 describes", async () => {
    const env = await fresh();
    expect(await env.auth.challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(env.auth.randomText(32)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

async function seed(env: Env, overrides: Partial<Parameters<Env["accounts"]["setDriveToken"]>[1]> = {}, remember = true) {
  await env.accounts.saveDriveAccount({ id: ID, provider: "dropbox", label: "a@example.com", providerUserId: "dbid:AAA111", remember, createdAt: 1, lastUsedAt: 1 });
  await env.accounts.setDriveToken(ID, { token: "sl.OLD", expiresAt: Date.now() - 1000, scopes: [], refreshToken: "REFRESH-TEST-TOKEN-0001", refreshUntil: Date.now() + DAY, ...overrides }, remember);
}

describe("keeping a Dropbox sign-in", () => {
  it("uses the token it has while it lasts, and renews it without a window when it has run out", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    await seed(env, { token: "sl.FRESH", expiresAt: Date.now() + 3 * 60 * 60 * 1000 });
    expect(await env.auth.dropboxToken(ID, { fetchImpl: dropbox.fetch })).toBe("sl.FRESH");
    expect(dropbox.refreshes).toBe(0);

    await env.accounts.setDriveToken(ID, { token: "sl.OLD", expiresAt: Date.now() - 1000, scopes: [], refreshToken: dropbox.refreshToken, refreshUntil: Date.now() + DAY }, true);
    expect(await env.auth.dropboxToken(ID, { fetchImpl: dropbox.fetch })).toBe("sl.RENEWED-1");
    // the renewal sent the refresh token and the app key and no secret, and pushed the 30 days on
    expect(dropbox.lastTokenRequest!.get("grant_type")).toBe("refresh_token");
    expect(dropbox.lastTokenRequest!.get("client_id")).toBe("app-key-123");
    expect(dropbox.lastTokenRequest!.has("client_secret")).toBe(false);
    const kept = await env.accounts.getDriveToken(ID);
    expect(kept).toMatchObject({ token: "sl.RENEWED-1", refreshToken: dropbox.refreshToken });
    expect(kept!.refreshUntil!).toBeGreaterThan(Date.now() + 29 * DAY);
  });

  it("renews once when several downloads ask at the same moment", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    await seed(env);
    const tokens = await Promise.all(Array.from({ length: 6 }, () => env.auth.dropboxToken(ID, { fetchImpl: dropbox.fetch })));
    expect(new Set(tokens)).toEqual(new Set(["sl.RENEWED-1"]));
    expect(dropbox.refreshes).toBe(1);
  });

  it("renews on request even if the token looks valid (Dropbox said it had run out)", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    await seed(env, { token: "sl.LOOKS-FINE", expiresAt: Date.now() + 3 * 60 * 60 * 1000 });
    expect(await env.auth.dropboxToken(ID, { force: true, fetchImpl: dropbox.fetch })).toBe("sl.RENEWED-1");
  });

  it("forgets a remembered sign-in that has not been used for 30 days, and asks for a click", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    await seed(env, { refreshUntil: Date.now() - 1000 });
    await expect(env.auth.dropboxToken(ID, { fetchImpl: dropbox.fetch })).rejects.toMatchObject({ kind: "auth", message: expect.stringMatching(/30 days/), reauth: { provider: "dropbox", accountId: ID } });
    expect(dropbox.refreshes).toBe(0);
    expect(await env.accounts.getDriveToken(ID)).toBeNull();
  });

  it("asks for a click when Dropbox no longer knows the refresh token (it was taken back)", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    await seed(env, { refreshToken: "REVOKED-ELSEWHERE" });
    await expect(env.auth.dropboxToken(ID, { fetchImpl: dropbox.fetch })).rejects.toMatchObject({ kind: "auth", reauth: { provider: "dropbox", accountId: ID } });
    expect(await env.accounts.getDriveToken(ID)).toBeNull();
  });

  it("does not forget the sign-in because Dropbox could not be reached", async () => {
    const env = await fresh();
    await seed(env);
    const offline = (async () => Promise.reject(new TypeError("Failed to fetch"))) as typeof fetch;
    await expect(env.auth.dropboxToken(ID, { fetchImpl: offline })).rejects.toMatchObject({ kind: "network" });
    expect(await env.accounts.getDriveToken(ID)).toMatchObject({ refreshToken: "REFRESH-TEST-TOKEN-0001" });
  });

  it("asks for a click when there is no refresh token to renew with, or no sign-in at all", async () => {
    const env = await fresh();
    await seed(env, { refreshToken: undefined, refreshUntil: undefined });
    await expect(env.auth.dropboxToken(ID)).rejects.toMatchObject({ kind: "auth" });
    await expect(env.auth.dropboxToken("dropbox:dbid:NOBODY")).rejects.toMatchObject({ kind: "auth", reauth: { accountId: "dropbox:dbid:NOBODY" } });
  });
});

describe("disconnecting", () => {
  it("takes the permission back at Dropbox, and forgets the account and its tokens here", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    await seed(env, { token: dropbox.token, expiresAt: Date.now() + 3 * 60 * 60 * 1000 });
    expect(await env.auth.disconnectDropbox(ID, { revoke: true, fetchImpl: dropbox.fetch })).toEqual({ revoked: true });
    expect(dropbox.revoked).toEqual([`Bearer ${dropbox.token}`]);
    expect(await env.accounts.listDriveAccounts()).toEqual([]);
    expect(await env.accounts.getDriveToken(ID)).toBeNull();
  });

  it("forgets the account here even when Dropbox can't be reached, and says it could not take the permission back", async () => {
    const env = await fresh();
    await seed(env, { token: "sl.FRESH", expiresAt: Date.now() + 3 * 60 * 60 * 1000 });
    const offline = (async () => Promise.reject(new TypeError("Failed to fetch"))) as typeof fetch;
    expect(await env.auth.disconnectDropbox(ID, { revoke: true, fetchImpl: offline })).toEqual({ revoked: false });
    expect(await env.accounts.listDriveAccounts()).toEqual([]);
  });

  it("only forgets here when asked not to revoke", async () => {
    const env = await fresh();
    const dropbox = new FakeDropbox();
    await seed(env, { token: dropbox.token, expiresAt: Date.now() + 3 * 60 * 60 * 1000 });
    expect(await env.auth.disconnectDropbox(ID, { revoke: false, fetchImpl: dropbox.fetch })).toEqual({ revoked: false });
    expect(dropbox.requests).toHaveLength(0);
    expect(await env.accounts.listDriveAccounts()).toEqual([]);
  });

  it("is forgotten with every other drive sign-in when the person signs out of DLWAY", async () => {
    const env = await fresh();
    await seed(env);
    await env.accounts.forgetAllDriveAccounts();
    expect(await env.accounts.listDriveAccounts()).toEqual([]);
    expect(await env.accounts.getDriveToken(ID)).toBeNull();
  });
});
