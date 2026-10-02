import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach } from "vitest";
import { openDatabase, get, getAll, getAllByIndex, put, bulkPut, del, bulkDelete, clearStore, canUseIndexedDb } from "../../lib/idb/db";

interface Row {
  id: string;
  group: string;
  value: number;
}

async function freshDb(name: string): Promise<IDBDatabase> {
  return openDatabase(name, 1, [
    { name: "rows", keyPath: "id", indexes: [{ name: "by_group", keyPath: "group" }] },
  ]);
}

describe("lib/idb/db", () => {
  it("reports IndexedDB as available under fake-indexeddb", () => {
    expect(canUseIndexedDb()).toBe(true);
  });

  it("creates stores and indexes on first open", async () => {
    const db = await freshDb("db-test-create");
    expect(db.objectStoreNames.contains("rows")).toBe(true);
    db.close();
  });

  it("round-trips a single record via put/get", async () => {
    const db = await freshDb("db-test-put-get");
    await put(db, "rows", { id: "a", group: "g1", value: 1 } satisfies Row);
    const back = await get<Row>(db, "rows", "a");
    expect(back).toEqual({ id: "a", group: "g1", value: 1 });
    db.close();
  });

  it("returns undefined for a missing key", async () => {
    const db = await freshDb("db-test-missing");
    expect(await get(db, "rows", "nope")).toBeUndefined();
    db.close();
  });

  it("getAll returns every record", async () => {
    const db = await freshDb("db-test-getall");
    await bulkPut(db, "rows", [
      { id: "a", group: "g1", value: 1 },
      { id: "b", group: "g1", value: 2 },
      { id: "c", group: "g2", value: 3 },
    ] satisfies Row[]);
    const all = await getAll<Row>(db, "rows");
    expect(all.map((r) => r.id).sort()).toEqual(["a", "b", "c"]);
    db.close();
  });

  it("getAllByIndex filters by the index value", async () => {
    const db = await freshDb("db-test-index");
    await bulkPut(db, "rows", [
      { id: "a", group: "g1", value: 1 },
      { id: "b", group: "g1", value: 2 },
      { id: "c", group: "g2", value: 3 },
    ] satisfies Row[]);
    const g1 = await getAllByIndex<Row>(db, "rows", "by_group", "g1");
    expect(g1.map((r) => r.id).sort()).toEqual(["a", "b"]);
    db.close();
  });

  it("deletes a record", async () => {
    const db = await freshDb("db-test-delete");
    await put(db, "rows", { id: "a", group: "g1", value: 1 } satisfies Row);
    await del(db, "rows", "a");
    expect(await get(db, "rows", "a")).toBeUndefined();
    db.close();
  });

  it("bulkDelete removes multiple records, bulkPut is a no-op on empty array", async () => {
    const db = await freshDb("db-test-bulk");
    await bulkPut(db, "rows", []);
    await bulkPut(db, "rows", [
      { id: "a", group: "g1", value: 1 },
      { id: "b", group: "g1", value: 2 },
    ] satisfies Row[]);
    await bulkDelete(db, "rows", ["a", "b"]);
    expect(await getAll(db, "rows")).toEqual([]);
    db.close();
  });

  it("clearStore wipes all records", async () => {
    const db = await freshDb("db-test-clear");
    await bulkPut(db, "rows", [{ id: "a", group: "g1", value: 1 }] satisfies Row[]);
    await clearStore(db, "rows");
    expect(await getAll(db, "rows")).toEqual([]);
    db.close();
  });

  it("put overwrites an existing record with the same key", async () => {
    const db = await freshDb("db-test-overwrite");
    await put(db, "rows", { id: "a", group: "g1", value: 1 } satisfies Row);
    await put(db, "rows", { id: "a", group: "g2", value: 2 } satisfies Row);
    expect(await get<Row>(db, "rows", "a")).toEqual({ id: "a", group: "g2", value: 2 });
    db.close();
  });
});
