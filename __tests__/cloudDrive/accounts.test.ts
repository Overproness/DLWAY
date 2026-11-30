// The accounts and tokens kept on this device, what signing out forgets, whether a drive can be used here, and that nothing secret survives in an error message.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import type { DriveAccount } from "@/lib/cloudDrive/types";
import { driveAvailability } from "@/lib/cloudDrive/config";
import { redactText } from "@/lib/objectStore/redact";

async function fresh() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  return import("@/lib/cloudDrive/accounts");
}

const account = (id: string, remember: boolean): DriveAccount => ({ id, provider: id.startsWith("google") ? "google" : "microsoft", label: `${id}@example.com`, providerUserId: id, remember, createdAt: 1, lastUsedAt: 1 });
const token = { token: "ya29.SECRET", expiresAt: Date.now() + 3_600_000, scopes: ["x"] };

describe("drive accounts", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("keeps a remembered account across a reload and forgets a session one", async () => {
    let accounts = await fresh();
    await accounts.saveDriveAccount(account("google:a", true));
    await accounts.saveDriveAccount(account("microsoft:b", false));
    await accounts.setDriveToken("google:a", token, true);
    expect((await accounts.listDriveAccounts()).map((a) => a.id).sort()).toEqual(["google:a", "microsoft:b"]);
    expect((await accounts.listDriveAccounts("google")).map((a) => a.id)).toEqual(["google:a"]);

    // a reload: memory is gone, the database stays
    vi.resetModules();
    accounts = await import("@/lib/cloudDrive/accounts");
    expect((await accounts.listDriveAccounts()).map((a) => a.id)).toEqual(["google:a"]);
    expect((await accounts.getDriveToken("google:a"))?.token).toBe("ya29.SECRET");
  });

  it("moves an account out of storage when it is no longer to be remembered", async () => {
    let accounts = await fresh();
    await accounts.saveDriveAccount(account("google:a", true));
    await accounts.setDriveToken("google:a", token, true);
    await accounts.saveDriveAccount(account("google:a", false));
    await accounts.setDriveToken("google:a", token, false);
    vi.resetModules();
    accounts = await import("@/lib/cloudDrive/accounts");
    expect(await accounts.listDriveAccounts()).toEqual([]);
    expect(await accounts.getDriveToken("google:a")).toBeNull();
  });

  it("removes an account with its token and resource keys", async () => {
    const accounts = await fresh();
    await accounts.saveDriveAccount(account("google:a", true));
    await accounts.setDriveToken("google:a", token, true);
    await accounts.rememberResourceKey("google:a", "file1", "0-key");
    expect(await accounts.resourceKeysFor("google:a")).toEqual({ file1: "0-key" });
    await accounts.removeDriveAccount("google:a");
    expect(await accounts.listDriveAccounts()).toEqual([]);
    expect(await accounts.getDriveToken("google:a")).toBeNull();
    expect(await accounts.resourceKeysFor("google:a")).toEqual({});
  });

  it("forgets everything, MSAL's storage included, when the person signs out of DLWAY", async () => {
    const accounts = await fresh();
    await accounts.saveDriveAccount(account("google:a", true));
    await accounts.saveDriveAccount(account("microsoft:b", false));
    localStorage.setItem("msal.3|something", "x");
    localStorage.setItem("firebase:authUser", "keep");
    await accounts.forgetAllDriveAccounts();
    expect(await accounts.listDriveAccounts()).toEqual([]);
    expect(localStorage.getItem("msal.3|something")).toBeNull();
    expect(localStorage.getItem("firebase:authUser")).toBe("keep");
  });

  it("raises an auth error, which names the account to sign in to, when a Google token has run out", async () => {
    await fresh();
    const accounts = await import("@/lib/cloudDrive/accounts");
    const { googleToken } = await import("@/lib/cloudDrive/google/auth");
    const { DriveError } = await import("@/lib/cloudDrive/types");
    await accounts.saveDriveAccount(account("google:a", true));
    await accounts.setDriveToken("google:a", { ...token, expiresAt: Date.now() + 30_000 }, true);
    const error = await googleToken("google:a").catch((e) => e);
    expect(error).toBeInstanceOf(DriveError);
    expect(error.kind).toBe("auth");
    expect(error.reauth).toEqual({ provider: "google", accountId: "google:a" });
    await accounts.setDriveToken("google:a", token, true);
    await expect(googleToken("google:a")).resolves.toBe("ya29.SECRET");
  });
});

describe("whether a drive can be used here", () => {
  it("says it isn't set up, is offline, or is blocked by policy", () => {
    expect(driveAvailability("google", { configured: false })).toMatchObject({ ok: false, reason: expect.stringMatching(/not set up/) });
    expect(driveAvailability("google", { configured: true, online: false, policy: null })).toMatchObject({ ok: false, reason: expect.stringMatching(/offline/) });
    expect(driveAvailability("microsoft", { configured: true, online: true, policy: { mode: "industry-gateway", networkOrigins: ["https://graph.microsoft.com"] } })).toMatchObject({ ok: false, reason: expect.stringMatching(/policy/) });
    expect(driveAvailability("microsoft", { configured: true, online: true, policy: { mode: "industry-gateway", networkOrigins: ["https://graph.microsoft.com", "https://login.microsoftonline.com"] } })).toEqual({ ok: true });
    expect(driveAvailability("google", { configured: true, online: true, policy: null })).toEqual({ ok: true });
  });
});

describe("what reaches a message", () => {
  it("cuts tokens, temporary download permissions and resource keys out", () => {
    const jwt = "eyJhbGciOiJSUzI1NiJ9.eyJhdWQiOiJncmFwaCJ9.c2lnbmF0dXJlLXRlc3Q";
    const said = redactText(`failed with ya29.abcDEF and ${jwt}; see https://x-my.sharepoint.com/d?tempauth=SECRET1 resourcekey=0-SECRET2 tempauth=SECRET3`);
    expect(said).not.toMatch(/ya29\.abc|eyJhbGci|SECRET1|SECRET2|SECRET3/);
  });
});
