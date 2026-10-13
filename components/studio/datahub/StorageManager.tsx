"use client";

import { useCallback, useEffect, useState } from "react";
import { HardDrive, Trash2, X, AlertTriangle, RefreshCw, Sparkles, Recycle, ListChecks } from "lucide-react";
import { listBlobs, deleteBlob, type BlobEntry } from "@/lib/dataHub/storage";
import { getStorageEstimate, isNearQuota, type StorageEstimate } from "@/lib/dataHub/quota";
import { sweepOrphanedBlobs, getActiveProject } from "@/lib/project-store";
import { useJobStore } from "@/lib/jobs/jobStore";
import { useToast } from "@/hooks/use-toast";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = -1;
  do {
    value /= 1024;
    unitIndex++;
  } while (value >= 1024 && unitIndex < units.length - 1);
  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

export function StorageManager({
  open,
  onClose,
  onOpenJobs,
}: {
  open: boolean;
  onClose: () => void;
  /** Opens DataHub's Jobs screen (artboard 14b) — where a gc job started from here reports progress. */
  onOpenJobs?: () => void;
}) {
  // null = not loaded yet (distinct from "loaded, zero blobs") so the loading
  // state can be derived instead of tracked separately.
  const [blobs, setBlobs] = useState<BlobEntry[] | null>(null);
  const [estimate, setEstimate] = useState<StorageEstimate | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BlobEntry | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sweeping, setSweeping] = useState(false);
  const [sweepConfirmOpen, setSweepConfirmOpen] = useState(false);
  const { toast } = useToast();
  const enqueueJob = useJobStore((s) => s.enqueue);

  const refresh = useCallback(async () => {
    setLoadError(null);
    try {
      const [blobList, storageEstimate] = await Promise.all([listBlobs(), getStorageEstimate()]);
      setBlobs(blobList.sort((a, b) => b.size - a.size));
      setEstimate(storageEstimate);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  const handleDelete = useCallback(
    async (key: string) => {
      setDeletingKey(key);
      try {
        await deleteBlob(key);
        setBlobs((prev) => (prev ? prev.filter((b) => b.key !== key) : prev));
        const storageEstimate = await getStorageEstimate();
        setEstimate(storageEstimate);
      } catch (err) {
        toast({
          title: "Could not delete file",
          description: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setDeletingKey(null);
      }
    },
    [toast],
  );

  // Finds and removes every OPFS blob no saved project's assets reference anymore — the general
  // fix for a class of bug this app has hit more than once: a blob key silently dropped from a
  // reconstructed dataset's metadata (see lib/project-store.ts's sweepOrphanedBlobs) leaks
  // permanently, since no future *correctly-written* deletion path can find a reference that was
  // already lost by the time it runs. This is the one path that can still find and remove it —
  // it works from "what actually exists" against "what's actually still referenced," not from
  // trusting any single dataset's own (possibly already-incomplete) metadata.
  const handleSweep = useCallback(async () => {
    setSweeping(true);
    try {
      const { deletedKeys, freedBytes, failedKeys } = await sweepOrphanedBlobs();
      await refresh();
      if (deletedKeys.length === 0) {
        toast({ title: "Nothing to clean up", description: "No orphaned files were found." });
      } else {
        toast({
          title: `Removed ${deletedKeys.length} orphaned file${deletedKeys.length === 1 ? "" : "s"}`,
          description: `Freed ${formatBytes(freedBytes)}.${failedKeys.length ? ` ${failedKeys.length} couldn't be removed.` : ""}`,
        });
      }
    } catch (err) {
      toast({
        title: "Clean-up failed",
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSweeping(false);
    }
  }, [toast, refresh]);

  // Distinct from handleSweep above: sweepOrphanedBlobs targets the old flat, un-namespaced OPFS
  // key space; this targets chunk 3's newer per-project content-addressed blobs/ directory (the
  // one applyRecipe's stored transform outputs actually live in). Runs as a real background job
  // (lib/jobs/handlers/gc.ts) rather than an inline await, so it doesn't block this dialog.
  // Points at "View job history", not JobToasts: JobToasts deliberately only surfaces
  // import/extract/convert jobs as toasts ("a completed/failed gc or sync job popping a toast
  // would be noise, not useful feedback" — its own comment) — a gc job intentionally never shows
  // there, caught live when the first version of this button's copy claimed otherwise.
  const handleRunGc = useCallback(() => {
    const projectId = getActiveProject()?.id;
    if (!projectId) return;
    enqueueJob({ projectId, kind: "gc", title: "Clean up transform storage", input: {} });
    toast({ title: "Garbage collection started", description: "Check its progress under “View job history”." });
  }, [enqueueJob, toast]);

  if (!open) return null;

  const loading = blobs === null && !loadError;
  const blobList = blobs ?? [];
  const totalBlobBytes = blobList.reduce((sum, b) => sum + b.size, 0);
  const nearQuota = isNearQuota(estimate);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-5">
      <div className="flex h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-studio-border bg-studio-panel shadow-2xl">
        <div className="flex h-12 items-center justify-between border-b border-studio-border px-4">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-primary" />
            <span className="text-sm font-semibold">Local Storage</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={handleRunGc}
              title="Reconcile the newer per-project transform storage in the background"
              className="flex items-center gap-1.5 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              <Recycle className="h-3.5 w-3.5" />
              Clean up transform storage
            </button>
            {onOpenJobs && (
              <button
                onClick={onOpenJobs}
                title="View background job history"
                className="flex items-center gap-1.5 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <ListChecks className="h-3.5 w-3.5" />
                View job history
              </button>
            )}
            <button
              onClick={() => setSweepConfirmOpen(true)}
              disabled={sweeping || loading}
              title="Remove files no dataset references anymore"
              className="flex items-center gap-1.5 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {sweeping ? "Cleaning up…" : "Clean up orphaned files"}
            </button>
            <button onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded hover:bg-muted">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="border-b border-studio-border p-4">
          {estimate ? (
            <>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="text-muted-foreground">
                  {formatBytes(estimate.usageBytes)} of {formatBytes(estimate.quotaBytes)} used
                </span>
                <span className={nearQuota ? "font-medium text-destructive" : "text-muted-foreground"}>
                  {estimate.usagePercent.toFixed(1)}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={`h-full rounded-full ${nearQuota ? "bg-destructive" : "bg-primary"}`}
                  style={{ width: `${Math.min(100, estimate.usagePercent)}%` }}
                />
              </div>
              {nearQuota && (
                <p className="mt-1.5 text-[11px] text-destructive">
                  Storage is nearly full, delete unused files below to free up space.
                </p>
              )}
            </>
          ) : (
            <p className="text-xs text-muted-foreground">Storage quota is unavailable in this browser.</p>
          )}
          <p className="mt-2 text-[11px] text-muted-foreground">
            {blobList.length} file{blobList.length === 1 ? "" : "s"} ({formatBytes(totalBlobBytes)}) stored for
            imported datasets. Deleting a file here may break any dataset that still references it until
            it&apos;s re-imported.
          </p>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {loadError ? (
            <div className="flex flex-col items-center gap-2 p-4 text-center">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              <p className="text-xs text-destructive">{loadError}</p>
              <button
                onClick={() => void refresh()}
                className="flex items-center gap-1.5 rounded border border-studio-border px-2.5 py-1 text-xs hover:bg-muted"
              >
                <RefreshCw className="h-3 w-3" /> Retry
              </button>
            </div>
          ) : loading ? (
            <div className="p-4 text-center text-xs text-muted-foreground">Loading…</div>
          ) : blobList.length === 0 ? (
            <div className="p-4 text-center text-xs text-muted-foreground">No files stored yet.</div>
          ) : (
            <div className="space-y-1">
              {blobList.map((blob) => (
                <div
                  key={blob.key}
                  className="flex items-center justify-between gap-2 rounded border border-studio-border px-2.5 py-1.5 text-xs"
                >
                  <span className="min-w-0 flex-1 truncate font-mono">{blob.key}</span>
                  <span className="shrink-0 text-muted-foreground">{formatBytes(blob.size)}</span>
                  <button
                    onClick={() => setDeleteTarget(blob)}
                    disabled={deletingKey === blob.key}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-destructive hover:bg-destructive/10 disabled:opacity-50"
                    title="Delete this file"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(nextOpen) => !nextOpen && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &quot;{deleteTarget?.key}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              This can&apos;t be undone. Any dataset still referencing this file will break until
              it&apos;s re-imported.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleteTarget) void handleDelete(deleteTarget.key);
                setDeleteTarget(null);
              }}
              className={buttonVariants({ variant: "destructive" })}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={sweepConfirmOpen} onOpenChange={setSweepConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clean up orphaned files?</AlertDialogTitle>
            <AlertDialogDescription>
              Removes every file here that no dataset in any of your saved projects references
              anymore. Files still in use by a dataset, including datasets in projects other than
              the one you have open, are left alone. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setSweepConfirmOpen(false);
                void handleSweep();
              }}
              className={buttonVariants({ variant: "destructive" })}
            >
              Clean up
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
