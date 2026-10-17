// The Hugging Face connection: a pasted token, or a sign-in with its expiry, its scopes and its account. Everything that reads the token (Data Hub imports,
// the Hugging Face refresh step, Deployment) asks for it the way it always did, and a sign-in that has expired gives nothing back.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";

async function fresh() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  return import("@/lib/huggingface/token");
}

const HOUR = 3600_000;
const account = { name: "ana-ml", fullName: "Ana", avatarUrl: "https://x.example/a.png" };

describe("a pasted token", () => {
  beforeEach(() => vi.resetModules());

  it("is returned as the token, trimmed, and survives a reload when remembered", async () => {
    const token = await fresh();
    expect(await token.getHfToken()).toBeNull();
    expect(await token.getHfConnectionState()).toEqual({ state: "none" });
    await token.setHfToken("  hf_abc  ", true);
    expect(await token.getHfToken()).toBe("hf_abc");
    expect(await token.getHfConnectionState()).toEqual({ state: "token", account: undefined });
    expect(await token.isHfTokenRemembered()).toBe(true);

    // The same database, a new page: the token is read back from storage.
    vi.resetModules();
    const reloaded = await import("@/lib/huggingface/token");
    expect(await reloaded.getHfToken()).toBe("hf_abc");
  });

  it("is forgotten with the page when it was not to be remembered", async () => {
    const token = await fresh();
    await token.setHfToken("hf_abc", false);
    expect(await token.getHfToken()).toBe("hf_abc");
    expect(await token.isHfTokenRemembered()).toBe(false);
    vi.resetModules();
    expect(await (await import("@/lib/huggingface/token")).getHfToken()).toBeNull();
  });

  it("reads a token kept before sign-in existed, under the old key", async () => {
    const token = await fresh();
    const { openStudioDb } = await import("@/lib/idb/schema");
    const { put } = await import("@/lib/idb/db");
    await put(await openStudioDb(), "kv", { key: "huggingface.token", value: "hf_old" });
    expect(await token.getHfToken()).toBe("hf_old");
    expect(await token.getHfConnectionState()).toMatchObject({ state: "token" });
  });

  it("is removed, and an empty one removes it", async () => {
    const token = await fresh();
    await token.setHfToken("hf_abc", true);
    await token.setHfToken("   ", true);
    expect(await token.getHfToken()).toBeNull();
    await token.setHfToken("hf_def", true);
    await token.clearHfToken();
    expect(await token.getHfToken()).toBeNull();
    expect(await token.isHfTokenRemembered()).toBe(false);
  });

  it("learns whose it is once Hugging Face has said, and keeps the person's choice to remember it", async () => {
    const token = await fresh();
    await token.setHfToken("hf_abc", true);
    await token.setHfAccount(account);
    expect(await token.getHfConnectionState()).toEqual({ state: "token", account });
    vi.resetModules();
    expect((await (await import("@/lib/huggingface/token")).getHfConnection())?.account).toEqual(account);

    const other = await fresh();
    await other.setHfToken("hf_abc", false);
    await other.setHfAccount(account);
    expect(await other.isHfTokenRemembered()).toBe(false);
  });
});

describe("a sign-in", () => {
  it("gives the token while it lasts, with who it is for and what it may do", async () => {
    const token = await fresh();
    const now = Date.now();
    await token.setHfSignIn({ token: "hf_oauth_1", expiresAt: now + 8 * HOUR, scopes: ["openid", "profile", "contribute-repos"], account });
    expect(await token.getHfToken(now)).toBe("hf_oauth_1");
    expect(await token.getHfConnectionState(now)).toEqual({ state: "signed-in", account, expiresAt: now + 8 * HOUR, scopes: ["openid", "profile", "contribute-repos"] });
  });

  it("gives nothing back once it has expired, and says so, still knowing whose it was", async () => {
    const token = await fresh();
    const now = Date.now();
    await token.setHfSignIn({ token: "hf_oauth_1", expiresAt: now + HOUR, scopes: ["openid"], account });
    expect(await token.getHfToken(now + 2 * HOUR)).toBeNull();
    expect(await token.getHfConnectionState(now + 2 * HOUR)).toEqual({ state: "expired", account, expiredAt: now + HOUR });
    // The record is still there for the screen to say who needs to sign in again.
    expect((await token.getHfConnection())?.token).toBe("hf_oauth_1");
  });

  it("replaces a pasted token, and a pasted token replaces it", async () => {
    const token = await fresh();
    await token.setHfToken("hf_pasted", true);
    await token.setHfSignIn({ token: "hf_oauth_1", expiresAt: Date.now() + HOUR, scopes: [], account });
    expect(await token.getHfToken()).toBe("hf_oauth_1");
    await token.setHfToken("hf_pasted_again", true);
    expect(await token.getHfConnectionState()).toMatchObject({ state: "token" });
    expect(await token.getHfToken()).toBe("hf_pasted_again");
  });

  it("is read from storage after a reload, and by another tab once it is told to look again", async () => {
    const token = await fresh();
    await token.setHfSignIn({ token: "hf_oauth_1", expiresAt: Date.now() + HOUR, scopes: ["openid"], account });
    vi.resetModules();
    const reloaded = await import("@/lib/huggingface/token");
    expect(await reloaded.getHfToken()).toBe("hf_oauth_1");

    // The callback page of another tab signed in and wrote to the shared database; this tab looks again.
    const { openStudioDb } = await import("@/lib/idb/schema");
    const { put } = await import("@/lib/idb/db");
    await put(await openStudioDb(), "kv", { key: "huggingface.connection", value: { token: "hf_oauth_2", via: "signin", expiresAt: Date.now() + HOUR, scopes: [], account } });
    expect(await reloaded.getHfToken()).toBe("hf_oauth_1");
    reloaded.refreshHfConnection();
    expect(await reloaded.getHfToken()).toBe("hf_oauth_2");
  });

  it("tells whoever is watching when the connection changes", async () => {
    const token = await fresh();
    const seen = vi.fn();
    const stop = token.subscribeHfConnection(seen);
    await token.setHfToken("hf_abc", false);
    await token.clearHfToken();
    await token.setHfSignIn({ token: "hf_oauth_1", expiresAt: Date.now() + HOUR, scopes: [], account });
    expect(seen).toHaveBeenCalledTimes(3);
    stop();
    await token.clearHfToken();
    expect(seen).toHaveBeenCalledTimes(3);
  });
});
