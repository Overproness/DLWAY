import type { CopilotSession } from "./types";

// Sessions carry full block transcripts, too large for localStorage — hence
// IndexedDB. One object store, keyed by session id.

const DB_NAME = "dlway-copilot";
const STORE_NAME = "sessions";
const DB_VERSION = 1;
const MAX_SESSIONS = 30;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function getAll(db: IDBDatabase): Promise<CopilotSession[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result as CopilotSession[]);
    req.onerror = () => reject(req.error);
  });
}

async function evictOldSessions(db: IDBDatabase): Promise<void> {
  const all = await getAll(db);
  if (all.length <= MAX_SESSIONS) return;
  const toEvict = [...all].sort((a, b) => a.updatedAt - b.updatedAt).slice(0, all.length - MAX_SESSIONS);
  const tx = db.transaction(STORE_NAME, "readwrite");
  for (const s of toEvict) tx.objectStore(STORE_NAME).delete(s.id);
}

export async function saveSession(session: CopilotSession): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(session);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  await evictOldSessions(db);
  db.close();
}

export async function listSessions(): Promise<CopilotSession[]> {
  const db = await openDb();
  const sessions = await getAll(db);
  db.close();
  return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getSession(id: string): Promise<CopilotSession | null> {
  const db = await openDb();
  const session = await new Promise<CopilotSession | null>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve((req.result as CopilotSession) ?? null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return session;
}

export async function deleteSession(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export function createEmptySession(model: string): CopilotSession {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    title: "New chat",
    createdAt: now,
    updatedAt: now,
    turns: [],
    apiMessages: [],
    todos: [],
    model,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  };
}

export function deriveSessionTitle(firstUserMessage: string): string {
  const trimmed = firstUserMessage.trim().replace(/\s+/g, " ");
  if (!trimmed) return "New chat";
  return trimmed.length > 60 ? `${trimmed.slice(0, 57)}...` : trimmed;
}
