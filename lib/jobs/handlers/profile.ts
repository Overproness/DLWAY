// A second self-contained job kind, mirroring gc.ts's own precedent (see that file's comment):
// profiling a dataset version only ever touches chunk 6's profiling machinery and chunk 3's blob
// resolver, never DataHub.tsx's ingest path, so it carries none of the risk the ImportQueue swap
// (the other 6 still-unhandled JobKinds) would. Reuses the exact same registerFile → probe schema
// → profileTableSql → putCachedProfile sequence apply.ts's own best-effort post-Apply profiling
// already established, and getBlobByHash (chunk 3) to resolve the blob regardless of whether it's
// a legacy-adopted or real per-project hash — the same resolver toLegacyDataSource.ts now uses.
//
// What this is for: today a cached profile ([versionId, assetPath] in IDB `profiles`, what
// DatasetLibrary.tsx's "quality" column reads) is only ever produced automatically as a
// side-effect of Transform Window's Apply & save. Every other dataset — anything imported
// directly, via Kaggle, or migrated from the legacy store — has no cached profile and shows "—"
// with no way to get one short of running it through Transform Window. This job kind gives
// DatasetLibrary a real "Profile" action to fill that gap on demand for any dataset.

import { registerJobHandler } from "../runner";
import { createEngine } from "@/lib/dataHub/engine";
import { getBlobByHash } from "@/lib/dataHub/storage/opfs";
import { getFormat } from "@/lib/dataHub/formats/registry";
import { profileTableSql } from "@/lib/dataHub/engine/profile";
import { putCachedProfile } from "@/lib/dataHub/profile/profileStore";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import type { JobContext } from "../types";

/** Job.input shape for kind "profile" — a snapshot of the specific version/asset to profile,
 *  not just a datasetId, so a job already queued keeps profiling the version it was asked to
 *  even if the dataset moves to a newer one before the job runs. */
export interface ProfileJobInput {
  datasetId: string;
  versionId: string;
  treeId: string;
  assetPath: string;
}

let registered = false;

export function registerProfileJobHandler(): void {
  if (registered) return;
  registered = true;
  registerJobHandler("profile", async (ctx: JobContext) => {
    const input = ctx.job.input as ProfileJobInput;
    ctx.report({ unit: "steps", done: 0, total: 2, stage: "Resolving dataset…" });

    const asset = await useDatasetStore.getState().getAsset(input.treeId, input.assetPath);
    if (!asset || (!asset.blob && !asset.remote)) {
      throw new Error("Dataset asset not found — it may have been deleted or replaced by a newer version.");
    }

    const duckdbReader = getFormat(asset.formatId)?.duckdbReader;
    if (!duckdbReader) {
      throw new Error(`"${asset.formatId}" isn't a format this can profile yet.`);
    }

    const file = asset.blob ? await getBlobByHash(ctx.job.projectId, asset.blob.hash) : null;
    if (asset.blob && !file) {
      throw new Error("Dataset blob could not be resolved.");
    }

    ctx.report({ unit: "steps", done: 1, total: 2, stage: asset.remote ? "Profiling over HTTP…" : "Profiling…" });
    const engine = await createEngine();
    const registeredName = `profile-job-${ctx.job.id}`;
    try {
      let tableSql: string;
      if (asset.remote) {
        const [{ registerRemoteParquet }, { getHfToken }] = await Promise.all([import("@/lib/huggingface/remoteSource"), import("@/lib/huggingface/token")]);
        tableSql = await registerRemoteParquet(engine, asset.remote, registeredName, { token: await getHfToken(), signal: ctx.signal });
      } else {
        await engine.registerFile(registeredName, file!);
        tableSql = duckdbReader(registeredName);
      }
      const probe = await engine.query(`SELECT * FROM ${tableSql} LIMIT 0`);
      const profiles = await profileTableSql(engine, tableSql, probe.columns);
      await putCachedProfile(input.versionId, input.assetPath, profiles);
      ctx.report({ unit: "steps", done: 2, total: 2, stage: "Done" });
      return { columnCount: profiles.length };
    } finally {
      await engine.dropFile(registeredName).catch(() => {});
      await engine.close();
    }
  });
}
