// The key store: an S3 secret is kept as a key that signs but cannot be read back (WebCrypto, non-extractable), and signs exactly what the secret itself would; the secret is kept as typed
// only when query in place of private files needs it. Azure SAS and Google tokens are kept as they are. A forgotten key leaves nothing behind; a session-only key never reaches storage.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { presignUrl, signRequest } from "../../../lib/objectStore/sigv4";
import type { ObjectStoreConnection } from "../../../lib/objectStore/types";

const SECRET = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
const connection = (id: string, overrides: Partial<ObjectStoreConnection> = {}): ObjectStoreConnection => ({ id, name: id, provider: "s3", region: "us-east-1", bucket: "b", allowWrites: false, createdAt: 0, ...overrides });

let connections: typeof import("../../../lib/objectStore/connections");

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  connections = await import("../../../lib/objectStore/connections");
});

/** Everything in IndexedDB's kv store, as text, to look for a secret in. */
async function storedText(): Promise<string> {
  const { openStudioDb } = await import("../../../lib/idb/schema");
  const db = await openStudioDb();
  const rows = await new Promise<unknown[]>((resolve, reject) => {
    const q = db.transaction("kv").objectStore("kv").getAll();
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  });
  return JSON.stringify(rows, (_k, v) => (v instanceof CryptoKey ? `[CryptoKey extractable=${v.extractable}]` : v));
}

describe("keeping an S3 key", () => {
  it("keeps the secret as a key that signs but cannot be read back, and it signs exactly as the secret does", async () => {
    await connections.saveConnection(connection("c1"), SECRET, { remember: true });
    const kept = await connections.getSecret("c1");
    expect(kept).toMatchObject({ accessKeyId: SECRET.accessKeyId });
    expect(kept && "secretAccessKey" in kept && kept.secretAccessKey).toBeFalsy();
    const key = (kept as { signingKey: CryptoKey }).signingKey;
    expect(key).toBeInstanceOf(CryptoKey);
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", key)).rejects.toThrow();
    expect(connections.hasRawSecret(kept)).toBe(false);

    const text = await storedText();
    expect(text).not.toContain(SECRET.secretAccessKey);
    expect(text).toContain("[CryptoKey extractable=false]");

    // one request, signed both ways
    const now = new Date("2015-08-30T12:36:00Z");
    const request = { method: "GET", url: "https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08", headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" }, payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", region: "us-east-1", service: "iam", now };
    const withSecret = await signRequest({ ...request, credentials: SECRET });
    const withKey = await signRequest({ ...request, credentials: kept as typeof SECRET });
    expect(withKey.signature).toBe(withSecret.signature);
    const link = { method: "GET" as const, url: "https://examplebucket.s3.amazonaws.com/test.txt", region: "us-east-1", expiresInSeconds: 86400, now: new Date("2013-05-24T00:00:00Z") };
    expect(await presignUrl({ ...link, credentials: kept as typeof SECRET })).toBe(await presignUrl({ ...link, credentials: SECRET }));
  });

  it("keeps the secret as typed only when asked (query in place of private files needs it)", async () => {
    await connections.saveConnection(connection("c2"), SECRET, { remember: true, keepSecret: true });
    const kept = await connections.getSecret("c2");
    expect(kept).toMatchObject(SECRET);
    expect(connections.hasRawSecret(kept)).toBe(true);
  });

  it("holds a session-only key in memory, turned into a signing key too, and never writes it", async () => {
    await connections.saveConnection(connection("c3"), SECRET, { remember: false });
    expect(await connections.getSecret("c3")).toMatchObject({ accessKeyId: SECRET.accessKeyId });
    expect(await connections.isSecretRemembered("c3")).toBe(false);
    expect(await storedText()).not.toContain("AKIDEXAMPLE");
  });

  it("forgets a key without leaving it behind, and removing a connection removes its key", async () => {
    await connections.saveConnection(connection("c4"), SECRET, { remember: true });
    await connections.forgetSecret("c4");
    expect(await connections.getSecret("c4")).toBeNull();
    expect(await connections.getConnection("c4")).not.toBeNull();
    await connections.saveConnection(connection("c5"), SECRET, { remember: true });
    await connections.removeConnection("c5");
    expect(await connections.getConnection("c5")).toBeNull();
    expect(await storedText()).not.toContain("AKIDEXAMPLE");
  });
});

describe("keeping an Azure SAS and a Google token", () => {
  it("keeps them as they are (they are what is sent), and gives them back", async () => {
    await connections.saveConnection(connection("az", { provider: "azure", endpoint: "https://a.blob.core.windows.net" }), { kind: "sas", sas: "sv=1&sig=x" }, { remember: true });
    await connections.saveConnection(connection("g", { provider: "gcs" }), { kind: "token", token: "ya29.t", givenAt: 5 }, { remember: true });
    expect(await connections.getSecret("az")).toEqual({ kind: "sas", sas: "sv=1&sig=x" });
    expect(await connections.getSecret("g")).toEqual({ kind: "token", token: "ya29.t", givenAt: 5 });
  });

  it("records when a connection was last tried, without anything that signs", async () => {
    await connections.saveConnection(connection("t"), null, { remember: true });
    await connections.recordTest("t", { ok: false, detail: "Listing failed at https://b.s3.amazonaws.com/?X-Amz-Signature=abc&X-Amz-Credential=AKIDEXAMPLE (AccessDenied)" }, 1234);
    const saved = await connections.getConnection("t");
    expect(saved?.lastTest).toMatchObject({ at: 1234, ok: false });
    expect(saved?.lastTest?.detail).not.toMatch(/X-Amz|AKIDEXAMPLE|abc/);
  });
});
