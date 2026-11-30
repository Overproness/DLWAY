"use client";

// State for the Storage view: the scan of one project, what is selected, the delete waiting for a yes, and the encoders the browser
// has downloaded. Nothing is read until the view opens, and a delete rescans so the numbers on screen are the project's, not a
// guess at what the delete did.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { getActiveProjectId, loadSavedProjects, type SavedSession } from "@/lib/project-store";
import {
  cleanUpUnusedFiles,
  deleteStorageItems,
  describeDeletion,
  scanProjectStorage,
  type DeletionPlan,
  type StorageActionId,
  type StorageItem,
  type StorageModule,
  type StorageReport,
} from "@/lib/storage";
import { deleteEncoderCache, listEncoderCache, type CachedEncoder } from "@/lib/storage/cacheStorage";
import { scanBrowserBreakdown, type BrowserBreakdown } from "@/lib/storage/browserBreakdown";
import { sweepStaleDownloads } from "@/lib/net/downloads/fetchFile";
import { deleteKeptDownload, listKeptDownloads, type KeptDownload } from "@/lib/net/downloads/kept";
import { formatBytes, plural } from "../datahub/ui/format";

/** Items under this size are folded away until asked for: a project has many small records and few that matter. */
export const SMALL_ITEM_BYTES = 1024;

export interface PendingDelete {
  action: StorageActionId;
  /** What each chosen item would do, worked out now. */
  plans: DeletionPlan[];
}

export function useStorage() {
  const [projects, setProjects] = useState<SavedSession[]>([]);
  const [chosenProjectId, setProjectId] = useState<string | null>(null);
  const [report, setReport] = useState<StorageReport | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [module, setModule] = useState<StorageModule | "all">("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<PendingDelete | null>(null);
  const [working, setWorking] = useState(false);
  const [encoders, setEncoders] = useState<CachedEncoder[] | null>(null);
  const [breakdown, setBreakdown] = useState<BrowserBreakdown | null>(null);
  const scanId = useRef(0);
  const abort = useRef<AbortController | null>(null);

  // The open project is shown first; the person can look at another.
  const openProjectId = getActiveProjectId();
  const projectId = chosenProjectId ?? openProjectId ?? projects[0]?.id ?? null;
  const isOpenProject = !!projectId && projectId === openProjectId;

  useEffect(() => {
    const refresh = () => setProjects(loadSavedProjects());
    refresh();
    window.addEventListener("studio:projectsChanged", refresh);
    return () => window.removeEventListener("studio:projectsChanged", refresh);
  }, []);

  const scan = useCallback(async (id: string | null = projectId): Promise<StorageReport | null> => {
    if (!id) return null;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const mine = ++scanId.current;
    setScanning(true);
    setError(null);
    try {
      const next = await scanProjectStorage(id, { signal: controller.signal });
      if (mine !== scanId.current) return null;
      setReport(next);
      setSelected(new Set());
      return next;
    } catch (cause) {
      if (controller.signal.aborted) return null;
      setError(cause instanceof Error ? cause.message : String(cause));
      return null;
    } finally {
      if (mine === scanId.current) setScanning(false);
    }
  }, [projectId]);

  const scanEncoders = useCallback(async () => setEncoders(await listEncoderCache()), []);

  /** What lives in the browser outside this project: kept downloads, checkpoints, other projects' files. Downloads that were left long enough are cleared first, as they are when a download starts. */
  const scanBreakdown = useCallback(async () => {
    if (!projectId) return;
    // Said when it happens: something that was in the browser's total a moment ago is gone, and the person should be told what and how much.
    const before = (await listKeptDownloads().catch(() => [])).reduce((sum, d) => sum + d.bytes, 0);
    const cleared = await sweepStaleDownloads().catch(() => 0);
    if (cleared > 0) {
      const after = (await listKeptDownloads().catch(() => [])).reduce((sum, d) => sum + d.bytes, 0);
      toast.info(`Cleared ${plural(cleared, "old download")}`, { id: "storage-cleared-downloads", description: `Gave back about ${formatBytes(Math.max(0, before - after))}. A download that finished more than a day ago, or stopped more than a week ago, is cleared when Storage opens or another download starts.` });
      void scan(projectId);
    }
    setBreakdown(await scanBrowserBreakdown(projectId));
  }, [projectId, scan]);

  useEffect(() => {
    if (!projectId) return;
    /* eslint-disable react-hooks/set-state-in-effect -- reading the project's storage is the external system this view mirrors: choosing a project clears what was shown and reads the new one */
    setReport(null);
    setModule("all");
    void scan(projectId);
    /* eslint-enable react-hooks/set-state-in-effect */
    return () => abort.current?.abort();
  }, [projectId, scan]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Cache Storage is read once the view is open
    void scanEncoders();
  }, [scanEncoders]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the browser's file storage is read once the view is open
    void scanBreakdown();
  }, [scanBreakdown]);

  const items = useMemo(() => (report?.items ?? []).filter((item) => module === "all" || item.module === module), [report, module]);
  const shown = useMemo(() => items.filter((item) => item.bytes >= SMALL_ITEM_BYTES), [items]);
  const small = useMemo(() => items.filter((item) => item.bytes < SMALL_ITEM_BYTES), [items]);

  const toggle = useCallback((id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  /** Works out what a delete would do and asks for a yes. */
  const ask = useCallback(
    async (chosen: StorageItem[], action: StorageActionId = "delete") => {
      if (!projectId || chosen.length === 0) return;
      setWorking(true);
      try {
        const plans: DeletionPlan[] = [];
        for (const item of chosen) plans.push(await describeDeletion(projectId, item, action));
        setPending({ action, plans });
      } catch (cause) {
        toast.error(cause instanceof Error ? cause.message : "Could not work out what that would do.");
      } finally {
        setWorking(false);
      }
    },
    [projectId],
  );

  const cancel = useCallback(() => setPending(null), []);

  const confirm = useCallback(async () => {
    if (!projectId || !pending) return;
    const allowed = pending.plans.filter((plan) => !plan.refusal).map((plan) => plan.item);
    const before = report?.totalBytes ?? 0;
    setPending(null);
    setWorking(true);
    try {
      const result = await deleteStorageItems(projectId, allowed, pending.action);
      const after = await scan(projectId);
      // The project's own total, before and after, includes records as well as files; the file bytes alone can read 0 for a delete that
      // only removed records.
      const freed = Math.max(result.freedBytes, after ? before - after.totalBytes : 0);
      if (result.ok) toast.success(`Deleted ${plural(result.deleted, "item")}`, { description: freed > 0 ? `Gave back about ${formatBytes(freed)}.` : "Nothing measurable was freed." });
      else toast.error(result.message ?? "Could not delete that.", result.deleted > 0 ? { description: `${plural(result.deleted, "item")} deleted before it stopped.` } : undefined);
    } finally {
      setWorking(false);
      void scanEncoders();
    }
  }, [projectId, pending, report, scan, scanEncoders]);

  const removeEncoder = useCallback(
    async (group: CachedEncoder) => {
      setWorking(true);
      try {
        const freed = await deleteEncoderCache(group);
        toast.success(`Removed ${group.id}`, { description: freed > 0 ? `Gave back ${formatBytes(freed)}. It is downloaded again the next time it is needed.` : undefined });
        await scanEncoders();
        void scan(projectId);
      } finally {
        setWorking(false);
      }
    },
    [projectId, scan, scanEncoders],
  );

  /** Deletes kept downloads (the pieces of a file that was fetched), then reads the numbers again. */
  const removeDownloads = useCallback(
    async (list: KeptDownload[]) => {
      const doomed = list.filter((download) => !download.active);
      if (doomed.length === 0) return;
      setWorking(true);
      try {
        let freed = 0;
        for (const download of doomed) freed += await deleteKeptDownload(download);
        toast.success(doomed.length === 1 ? `Deleted ${doomed[0].label}` : `Deleted ${plural(doomed.length, "download")}`, { description: `Gave back about ${formatBytes(freed)}.` });
        await scanBreakdown();
        void scan(projectId);
      } catch (cause) {
        toast.error(cause instanceof Error ? cause.message : "Could not delete that.");
      } finally {
        setWorking(false);
      }
    },
    [projectId, scan, scanBreakdown],
  );

  /** Removes the files nothing uses any more (the old Data Hub storage dialog's "Clean up orphaned files"), then reads the project again. */
  const cleanUp = useCallback(async () => {
    if (!projectId) return;
    setWorking(true);
    try {
      const result = await cleanUpUnusedFiles(projectId);
      await scan(projectId);
      if (result.removed === 0 && result.failed === 0) toast.success("Nothing to clean up", { description: "Every file in the browser's store is used by something." });
      else toast[result.failed > 0 ? "info" : "success"](`Removed ${plural(result.removed, "unused file")}`, { description: `Gave back about ${formatBytes(result.freedBytes)}.${result.failed > 0 ? ` ${plural(result.failed, "file")} could not be removed.` : ""}` });
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "The clean-up did not finish.");
    } finally {
      setWorking(false);
    }
  }, [projectId, scan]);

  const keepStorage = useCallback(async () => {
    try {
      const granted = (await navigator.storage?.persist?.()) ?? false;
      toast[granted ? "success" : "info"](granted ? "Storage will be kept" : "The browser did not agree to keep this storage", {
        description: granted ? "The browser will not clear this site's data when space runs low." : "It decides on its own; installing the app or using the site often can help.",
      });
    } finally {
      void scan(projectId);
    }
  }, [projectId, scan]);

  return {
    projects, projectId, setProjectId, isOpenProject, report, scanning, error, rescan: () => scan(projectId),
    module, setModule, shown, small, selected, toggle, clearSelection: () => setSelected(new Set()),
    pending, ask, cancel, confirm, working, encoders, removeEncoder, keepStorage, cleanUp, breakdown, removeDownloads,
  };
}

export type StorageController = ReturnType<typeof useStorage>;
