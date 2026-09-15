"use client";

// The user's Hugging Face access token. It never leaves the browser except as an Authorization
// header sent straight to *.huggingface.co — never to the DLWAY server, never into job input
// (jobs are persisted to IndexedDB), bundles or logs.
//
// "Remember on this device" (the default) keeps it in this browser's IndexedDB so it survives a
// reload; unticked, it lives only in memory for the session. IndexedDB is readable by any script
// running on this origin, which is why the choice is offered at all.

import { del as idbDel, get as idbGet, put as idbPut } from "@/lib/idb/db";
import { openStudioDb } from "@/lib/idb/schema";

const KV_KEY = "huggingface.token";

let memoryToken: string | null = null;
/** undefined = IndexedDB not consulted yet this session. */
let rememberedLoaded: string | null | undefined;

async function readRemembered(): Promise<string | null> {
  if (rememberedLoaded !== undefined) return rememberedLoaded;
  try {
    const db = await openStudioDb();
    const row = await idbGet<{ key: string; value: string }>(db, "kv", KV_KEY);
    rememberedLoaded = row?.value ?? null;
  } catch {
    rememberedLoaded = null;
  }
  return rememberedLoaded;
}

export async function getHfToken(): Promise<string | null> {
  return memoryToken ?? (await readRemembered());
}

export async function isHfTokenRemembered(): Promise<boolean> {
  return (await readRemembered()) !== null;
}

export async function setHfToken(token: string, remember: boolean): Promise<void> {
  const trimmed = token.trim();
  memoryToken = trimmed || null;
  try {
    const db = await openStudioDb();
    if (remember && trimmed) {
      await idbPut(db, "kv", { key: KV_KEY, value: trimmed });
      rememberedLoaded = trimmed;
    } else {
      await idbDel(db, "kv", KV_KEY);
      rememberedLoaded = null;
    }
  } catch {
    // Storage unavailable: the in-memory token still works for this session.
  }
}

export async function clearHfToken(): Promise<void> {
  await setHfToken("", false);
}

/** Test-only. */
export function resetHfTokenForTests(): void {
  memoryToken = null;
  rememberedLoaded = undefined;
}
