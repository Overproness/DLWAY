"use client";

// The "export" job: writes a .dlway bundle. The save target (a picked file handle, a project
// subfolder, or an in-memory download) has to be chosen during the click, before the job starts,
// and file handles aren't something to persist with the job — so targets wait here, keyed by job
// id. A job reloaded from IndexedDB without its target fails with a clear "export again".

import { registerJobHandler } from "../runner";
import { useJobStore } from "../jobStore";
import { createByteReporter } from "../throughput";
import type { JobContext } from "../types";
import type { BundleTarget, ExportSelection } from "@/lib/dataHub/bundle/exportBundle";

export interface BundleExportJobInput {
  selections: ExportSelection[];
  fileName: string;
}

const targets = new Map<string, BundleTarget>();
let registered = false;

export function registerBundleExportJobHandler(): void {
  if (registered) return;
  registered = true;
  registerJobHandler("export", async (ctx: JobContext) => {
    const input = ctx.job.input as BundleExportJobInput;
    const target = targets.get(ctx.job.id);
    if (!target) throw new Error("The save location was lost when the page reloaded. Export the bundle again.");
    const { planExport, exportToTarget } = await import("@/lib/dataHub/bundle/exportBundle");
    ctx.report({ unit: "steps", done: 0, stage: "Collecting versions…" });
    const plan = await planExport(input.selections);
    let report: ((bytes: number) => void) | null = null;
    const bytes = await exportToTarget(ctx.job.projectId, plan, target, {
      signal: ctx.signal,
      onProgress: (done, total) => {
        report ??= createByteReporter(ctx.report, { total, stage: `Writing ${input.fileName}…` });
        report(done);
      },
    });
    ctx.log("info", `Wrote ${input.fileName} (${plan.entries.length} dataset${plan.entries.length === 1 ? "" : "s"}, ${bytes.toLocaleString()} bytes).`);
    // Kept until success, so Retry on a failed export writes to the same place.
    targets.delete(ctx.job.id);
    return { bytes, fileName: input.fileName, target: target.kind };
  });
}

export function enqueueBundleExport(projectId: string, input: BundleExportJobInput, target: BundleTarget): string {
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `job-${Date.now()}`;
  targets.set(id, target);
  useJobStore.getState().enqueue({ id, projectId, kind: "export", title: input.fileName, input });
  return id;
}
