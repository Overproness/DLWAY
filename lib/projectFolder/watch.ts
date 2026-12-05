// Notices every change to the Studio's database that a project folder may carry, whichever module makes it. A
// preparation step, a dataset version or research notes are written without the project record changing, so the
// project's manifest event alone would leave the folder behind.
import { DB_NAME } from "@/lib/idb/schema";
import { PROJECT_STORES } from "./scope";

const listeners = new Set<() => void>();
let installed = false;

function wrap(prototype: object, method: string): void {
  const proto = prototype as Record<string, (...args: unknown[]) => unknown>;
  const original = proto[method];
  proto[method] = function (this: unknown, ...args: unknown[]) {
    const result = original.apply(this, args);
    // `this` is the store itself, or a cursor whose source is a store or one of its indexes.
    const source = this instanceof IDBObjectStore ? this : (this as IDBCursor).source;
    const store = "objectStore" in source ? (source as IDBIndex).objectStore : (source as IDBObjectStore);
    if (store.transaction.db.name === DB_NAME && PROJECT_STORES.includes(store.name)) for (const listener of listeners) listener();
    return result;
  };
}

/** Calls `listener` after each such write is asked for. The write itself is untouched. Returns a function that stops it. */
export function onProjectWrite(listener: () => void): () => void {
  if (!installed && typeof IDBObjectStore !== "undefined") {
    installed = true;
    for (const method of ["put", "add", "delete", "clear"]) wrap(IDBObjectStore.prototype, method);
    if (typeof IDBCursor !== "undefined") for (const method of ["update", "delete"]) wrap(IDBCursor.prototype, method);
  }
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
