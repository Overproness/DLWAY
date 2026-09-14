// The first CRUD layer over the IDB `profiles` store (defined in lib/idb/schema.ts since chunk 1,
// unused until now — the same situation recipeStore.ts found the `recipes` store in). Keyed
// [versionId, assetPath] exactly per the plan's own schema table. Versions are immutable, so
// there is no invalidation to build: a cached profile for a given version never goes stale.

import { get as idbGet, put as idbPut } from "@/lib/idb/db";
import { openStudioDb } from "@/lib/idb/schema";
import type { ColumnProfile } from "../eda";

export interface CachedProfile {
  versionId: string;
  assetPath: string;
  profiles: ColumnProfile[];
  computedAt: number;
}

export async function getCachedProfile(versionId: string, assetPath: string): Promise<CachedProfile | null> {
  const db = await openStudioDb();
  const row = await idbGet<CachedProfile>(db, "profiles", [versionId, assetPath]);
  return row ?? null;
}

export async function putCachedProfile(versionId: string, assetPath: string, profiles: ColumnProfile[]): Promise<void> {
  const db = await openStudioDb();
  const record: CachedProfile = { versionId, assetPath, profiles, computedAt: Date.now() };
  await idbPut(db, "profiles", record);
}
