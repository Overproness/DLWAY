// Proves fake-indexeddb is wired up correctly for chunk 1 (lib/idb/*) to build on:
// a plain IDBFactory usable directly against the vitest "node" environment,
// with no jsdom/browser environment required.
import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";

function openDb(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("kv", { keyPath: "key" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function put(db: IDBDatabase, value: { key: string; value: unknown }): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function get(db: IDBDatabase, key: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readonly");
    const req = tx.objectStore("kv").get(key);
    req.onsuccess = () => resolve(req.result?.value);
    req.onerror = () => reject(req.error);
  });
}

describe("fake-indexeddb availability", () => {
  it("exposes a global indexedDB with a working open/put/get round trip", async () => {
    const db = await openDb("dlway-smoke-test");
    await put(db, { key: "hello", value: { a: 1 } });
    expect(await get(db, "hello")).toEqual({ a: 1 });
    db.close();
  });
});
