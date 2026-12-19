"use client";

// Real dataset library view, built against design/DataHub Design.dc.html's chosen density
// variant (artboard 1a — "compact, pro density, 10 rows in view" — explicitly marked "chosen" in
// the design's own "Turn 1 — density explorations" section over 1b/1c) and re-skinned onto the
// app's actual light theme the same way JobCentre was, per artboard 2a's own light-theme variant
// of the identical layout.
//
// "Trash" *is* real (datasetStore.trashDataset/restoreDataset — a soft delete that sets
// Dataset.deletedAt and reuses project-store.ts's pre-existing archiveAsset(), which had zero
// callers anywhere before this and is the exact status legacyDataRegistryFromProject already
// filters on — so trashing a dataset also hides it from DataHub.tsx's main file list for free).
// removeDataset (the pre-existing hard delete) is reserved for "delete forever," reachable only
// from inside the trash view, and still permanent — the confirmation dialog says so plainly.
//
// Collections *are* real (Dataset.tags — a field that already existed in the model with zero
// readers or writers anywhere before this, the same situation trashDataset's archiveAsset reuse
// found itself in): flat, manually-assigned membership via a "Add N to collection…" bulk action
// and a per-row removable chip. A later pass closed artboard 16a's remaining three items: real
// drag-and-drop (dragging a row directly onto a collection in the picker panel below, calling the
// exact same addDatasetsToCollection the bulk action already used — a real ergonomic shortcut, not
// new membership semantics); "smart" collections (lib/dataHub/store/smartCollections.ts — a saved
// filter re-evaluated live against the current dataset list, never stored as per-dataset
// membership, so e.g. "everything from Kaggle" always reflects reality including a dataset
// imported after the collection was created); and nesting — deliberately the smallest real version
// of that idea rather than a new data model: a "/" in a collection's own name (manual or smart)
// groups it under that prefix in the picker panel, reusing Dataset.tags' existing plain-string
// shape as-is rather than inventing parent-pointer storage for it.
//
// Deliberately not reproduced from 1a/2a, disclosed rather than faked: the Uploads/Kaggle/
// Connections faceted sidebar (no such grouping concept exists in the data model beyond
// Dataset.origin, used here as a filter/sort dimension instead of a sidebar); the "⧉ Model"
// button (no clear single target — Model Builder needs a specific dataset+target selection this
// list doesn't have context for); the mockup's exact filter-pill wording (Tabular/Images/Text/
// Audio/Archives isn't how DatasetKind actually discriminates — tensor covers far more than
// "Images" alone — so the pills below use the real DatasetKind values present in the data instead
// of force-fitting mismatched labels).

import { useEffect, useMemo, useState, useCallback } from "react";
import { useToast } from "@/hooks/use-toast";
import { PipelineUsageNotice, usePipelinesUsing } from "@/components/studio/pipelines/PipelineUsageNotice";
import { describeDependents, findPipelinesUsing } from "@/lib/pipelines/assets/dependents";
import { X, Search, Plus, Trash2, HardDrive, RotateCcw, FolderPlus, Sparkles, ChevronDown, ArrowLeft } from "lucide-react";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { useJobStore } from "@/lib/jobs/jobStore";
import type { ProfileJobInput } from "@/lib/jobs/handlers/profile";
import { getCachedProfile } from "@/lib/dataHub/profile/profileStore";
import { useProfileCacheRevision } from "./useProfileCacheRevision";
import { getStorageEstimate, type StorageEstimate } from "@/lib/dataHub/quota";
import { checkKaggleUpdate, type KaggleUpdateStatus } from "@/lib/dataHub/kaggleSync";
import { useAccountStore } from "@/lib/account-store";
import type { Dataset, DatasetVersion } from "@/lib/dataHub/model/types";
import { askText } from "@/lib/askDialogs";
import {
  listSmartCollections,
  saveSmartCollection,
  deleteSmartCollection,
  matchesSmartCollectionFilter,
  type SmartCollectionDef,
} from "@/lib/dataHub/store/smartCollections";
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

function formatRelativeTime(ts: number | undefined): string {
  if (!ts) return "";
  const seconds = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

const KIND_ICON: Record<Dataset["kind"], string> = {
  tabular: "▦",
  document: "▤",
  manifest: "▥",
  tensor: "◨",
  geo: "◎",
};

const ORIGIN_LABEL: Record<Dataset["origin"], string> = {
  data_hub: "upload",
  kaggle_import: "kaggle",
  huggingface: "hugging face",
  cloud_storage: "cloud bucket",
  cloud_drive: "cloud drive",
  database: "database",
  transform: "transform",
  preprocessing_output: "prepflow",
};

const STATUS_META: Record<DatasetVersion["status"], { label: string; color: string }> = {
  ready: { label: "ready", color: "bg-success" },
  building: { label: "building…", color: "bg-amber-500" },
  failed: { label: "failed", color: "bg-destructive" },
};

type SortKey = "recent" | "name" | "size";

/** One row in the collections picker panel — a manual ("tag") entry is both clickable (sets the
 *  filter) and a real drop target (dragging a dataset row onto it adds membership); a smart entry
 *  never accepts a drop (its own onDragOver/onDrop props are simply omitted by the caller when
 *  entry.kind === "smart"), since there's no membership list a drop could write into. */
function CollectionPickerRow({
  entry,
  indented,
  isActive,
  isDragOver,
  onSelect,
  onDelete,
  onDragOver,
  onDragLeave,
  onDrop,
}: {
  entry: { kind: "tag" | "smart"; key: string; label: string; fullName: string };
  indented?: boolean;
  isActive: boolean;
  isDragOver: boolean;
  onSelect: () => void;
  onDelete?: () => void;
  onDragOver?: () => void;
  onDragLeave?: () => void;
  onDrop?: () => void;
}) {
  return (
    <div
      onDragOver={
        onDragOver
          ? (e) => {
              e.preventDefault();
              onDragOver();
            }
          : undefined
      }
      onDragLeave={onDragLeave}
      onDrop={
        onDrop
          ? (e) => {
              e.preventDefault();
              onDrop();
            }
          : undefined
      }
      className={`flex items-center gap-1.5 rounded px-2 py-1 text-[11.5px] hover:bg-muted/50 ${indented ? "ml-2.5" : ""} ${isActive ? "font-semibold text-primary" : ""} ${isDragOver ? "bg-primary/10 ring-1 ring-primary/40" : ""}`}
    >
      <button type="button" onClick={onSelect} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
        {entry.kind === "smart" && <Sparkles className="h-3 w-3 shrink-0 text-primary/70" />}
        <span className="truncate">{entry.label}</span>
      </button>
      {onDelete && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
          title="Delete this smart collection"
          className="shrink-0 text-muted-foreground/60 hover:text-destructive"
        >
          ×
        </button>
      )}
    </div>
  );
}

export function DatasetLibrary({
  open,
  onClose,
  onOpenDataset,
  onOpenStructure,
  onOpenProfile,
  onOpenSchema,
  onAddData,
  onReimportKaggle,
}: {
  open: boolean;
  onClose: () => void;
  onOpenDataset: (datasetId: string) => void;
  /** A dataset with no single primaryAssetPath (a folder-ingested multi-file tree — see
   *  ingestFolderDataset.ts) has nothing for onOpenDataset's legacy preview pane to show; this
   *  opens the Structure Manager instead, the only real way to work with that kind of dataset. */
  onOpenStructure: (datasetId: string) => void;
  /** Opens the full ProfileView (M3, artboard 8a) — reachable once a cached profile already
   *  exists (clicking the quality percentage itself), a real, dedicated deep-dive distinct from
   *  this row's own summary quality number. */
  onOpenProfile: (datasetId: string) => void;
  /** Opens the schema editor (M4, artboard 9a) — per-column types / semantic types / ML roles. */
  onOpenSchema: (datasetId: string) => void;
  onAddData: () => void;
  /** Opens the Kaggle import panel — the "Import latest" action on a Kaggle dataset whose
   *  upstream has a newer version. Re-imports through the existing full flow (lands as a new
   *  dataset, not an in-place new version — a disclosed limitation). */
  onReimportKaggle: () => void;
}) {
  const datasets = useDatasetStore((s) => s.datasets);
  const datasetOrder = useDatasetStore((s) => s.datasetOrder);
  const versions = useDatasetStore((s) => s.versions);
  const removeDatasets = useDatasetStore((s) => s.removeDatasets);
  const trashDatasets = useDatasetStore((s) => s.trashDatasets);
  const restoreDatasets = useDatasetStore((s) => s.restoreDatasets);
  const addDatasetsToCollection = useDatasetStore((s) => s.addDatasetsToCollection);
  const removeDatasetFromCollection = useDatasetStore((s) => s.removeDatasetFromCollection);
  const projectId = useDatasetStore((s) => s.projectId);
  const jobs = useJobStore((s) => s.jobs);
  const enqueueJob = useJobStore((s) => s.enqueue);

  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<Dataset["kind"] | "all">("all");
  type CollectionFilter = "all" | { kind: "tag"; name: string } | { kind: "smart"; id: string };
  const [collectionFilter, setCollectionFilter] = useState<CollectionFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("recent");
  const [smartCollections, setSmartCollections] = useState<SmartCollectionDef[]>([]);
  const [collectionPanelOpen, setCollectionPanelOpen] = useState(false);
  const [draggedDatasetId, setDraggedDatasetId] = useState<string | null>(null);
  const [dragOverCollection, setDragOverCollection] = useState<string | null>(null);
  const [newSmartOpen, setNewSmartOpen] = useState(false);
  const [newSmartName, setNewSmartName] = useState("");
  const [newSmartKind, setNewSmartKind] = useState<Dataset["kind"] | "">("");
  const [newSmartOrigin, setNewSmartOrigin] = useState<Dataset["origin"] | "">("");
  const [newSmartNameContains, setNewSmartNameContains] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [viewingTrash, setViewingTrash] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  // The pipelines that use what is about to be permanently deleted (its versions too: a step can be pinned to one).
  const versionIdsByDataset = useDatasetStore((s) => s.versionIdsByDataset);
  const idsAtRisk = useMemo(() => [...selected].flatMap((id) => [id, ...(versionIdsByDataset[id] ?? [])]), [selected, versionIdsByDataset]);
  const pipelinesUsingSelected = usePipelinesUsing(projectId, idsAtRisk, confirmDeleteOpen);
  const { toast } = useToast();
  const [deleting, setDeleting] = useState(false);
  const [quality, setQuality] = useState<Record<string, number | null>>({});
  const profileCacheRevision = useProfileCacheRevision();
  const [estimate, setEstimate] = useState<StorageEstimate | null>(null);
  /** Per-dataset Kaggle "check for updates" result — "checking" while the request is in flight. */
  const [kaggleUpdate, setKaggleUpdate] = useState<Record<string, KaggleUpdateStatus | "checking">>({});
  const getValidToken = useAccountStore((s) => s.getValidToken);

  const handleCheckKaggleUpdate = useCallback(
    async (dataset: Dataset, version: DatasetVersion | undefined) => {
      const ref = version?.kaggleRef;
      if (!ref) return;
      setKaggleUpdate((prev) => ({ ...prev, [dataset.id]: "checking" }));
      const token = await getValidToken();
      if (!token) {
        setKaggleUpdate((prev) => ({ ...prev, [dataset.id]: { state: "unknown", reason: "Sign in to check Kaggle for updates." } }));
        return;
      }
      const status = await checkKaggleUpdate(ref, token);
      setKaggleUpdate((prev) => ({ ...prev, [dataset.id]: status }));
    },
    [getValidToken],
  );

  useEffect(() => {
    if (open) void getStorageEstimate().then(setEstimate);
  }, [open]);

  const refreshSmartCollections = useCallback(() => {
    if (!projectId) return;
    void listSmartCollections(projectId).then(setSmartCollections);
  }, [projectId]);

  useEffect(() => {
    if (open) refreshSmartCollections();
  }, [open, refreshSmartCollections]);

  // Datasets with a "profile" job currently queued/running, so the quality cell can show
  // "profiling…" instead of a "Profile" button a user might otherwise click twice.
  const profilingDatasetIds = useMemo(() => {
    const ids = new Set<string>();
    for (const job of Object.values(jobs)) {
      if (job.kind !== "profile" || (job.state !== "queued" && job.state !== "running")) continue;
      const datasetId = (job.input as Partial<ProfileJobInput> | undefined)?.datasetId;
      if (datasetId) ids.add(datasetId);
    }
    return ids;
  }, [jobs]);

  // A cheap "did anything finish" signal for the quality-fetch effect below — counting rather
  // than diffing individual job ids, since re-fetching every dataset's cached profile on any
  // profile-job completion is inexpensive and simpler than tracking which one completed.
  const profileJobsDoneVersion = useMemo(
    () => Object.values(jobs).filter((j) => j.kind === "profile" && (j.state === "done" || j.state === "failed")).length,
    [jobs],
  );

  // Best-effort, per dataset: a cached profile only exists once something has actually asked
  // profile/index.ts's dispatcher for one (chunk 6), a version was produced via applyRecipe
  // (which now caches one eagerly — chunk 9's own follow-on), or a "Profile" job (below) has
  // finished. No cache means no quality score — rendered as "—" below, not a fabricated number.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const entries = await Promise.all(
        datasetOrder.map(async (id) => {
          const dataset = datasets[id];
          const version = dataset && versions[dataset.currentVersionId];
          if (!version?.primaryAssetPath) return [id, null] as const;
          const cached = await getCachedProfile(version.id, version.primaryAssetPath).catch(() => null);
          if (!cached || cached.profiles.length === 0) return [id, null] as const;
          // ColumnProfile.count is already the *total* row count for that column (both eda.ts's
          // JS path and engine/profile.ts's SQL path set it to the full sample/row length, with
          // `missing` as the null subset of it, not a separate tally to add on top) — summing
          // `count + missing` here double-counted every missing cell and understated quality.
          const totalCount = cached.profiles.reduce((sum, p) => sum + p.count, 0);
          const totalMissing = cached.profiles.reduce((sum, p) => sum + p.missing, 0);
          const pct = totalCount > 0 ? Math.round(100 * (1 - totalMissing / totalCount)) : null;
          return [id, pct] as const;
        }),
      );
      if (!cancelled) setQuality(Object.fromEntries(entries));
    })();
    return () => {
      cancelled = true;
    };
    // profileJobsDoneVersion re-triggers this fetch once a "Profile" job actually finishes —
    // otherwise a freshly-populated cache would sit unread until the library was closed/reopened.
  }, [open, datasetOrder, datasets, versions, profileJobsDoneVersion, profileCacheRevision]);

  const handleProfileDataset = useCallback(
    (dataset: Dataset, version: DatasetVersion) => {
      if (!projectId || !version.primaryAssetPath) return;
      enqueueJob({
        projectId,
        kind: "profile",
        title: `Profile ${dataset.name}`,
        input: {
          datasetId: dataset.id,
          versionId: version.id,
          treeId: version.treeId,
          assetPath: version.primaryAssetPath,
        } satisfies ProfileJobInput,
      });
    },
    [projectId, enqueueJob],
  );

  const activeIds = useMemo(() => datasetOrder.filter((id) => !datasets[id].deletedAt), [datasetOrder, datasets]);
  const trashedIds = useMemo(() => datasetOrder.filter((id) => datasets[id].deletedAt), [datasetOrder, datasets]);

  const availableKinds = useMemo(() => {
    const kinds = new Set<Dataset["kind"]>();
    for (const id of activeIds) kinds.add(datasets[id].kind);
    return [...kinds];
  }, [activeIds, datasets]);

  // Flat, manually-assigned collection names — Dataset.tags was already a typed field with zero
  // readers/writers anywhere in the app before this; membership is per-dataset string tags.
  const availableCollections = useMemo(() => {
    const names = new Set<string>();
    for (const id of activeIds) for (const t of datasets[id].tags ?? []) names.add(t);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [activeIds, datasets]);

  // Smart-collection membership is never stored — recomputed fresh every render from the live
  // dataset list, which is the entire point (a dataset added after the collection was created is
  // still correctly included, with no membership-list write needed anywhere).
  const smartCollectionIdsByDatasetId = useMemo(() => {
    if (smartCollections.length === 0) return new Map<string, string[]>();
    const map = new Map<string, string[]>();
    for (const id of activeIds) {
      const d = datasets[id];
      const matches = smartCollections.filter((sc) => matchesSmartCollectionFilter(d, sc.filter)).map((sc) => sc.id);
      if (matches.length > 0) map.set(id, matches);
    }
    return map;
  }, [activeIds, datasets, smartCollections]);

  // "Nested" collections, deliberately the smallest real version of that idea: a "/" in a
  // collection's own name (manual or smart) groups it under that literal prefix in the picker
  // panel — no parent-pointer data model needed, since Dataset.tags/SmartCollectionDef.name are
  // already plain strings and a "/" inside one is already valid content. Top-level entries (no
  // "/") and grouped entries are kept separate so the panel can render groups with an indented
  // header instead of flattening everything into one list.
  interface CollectionEntry {
    kind: "tag" | "smart";
    key: string; // the tag name, or the smart collection's id
    label: string; // the full name (used for filtering/dnd) — group rendering shows just the suffix
    fullName: string;
  }
  const collectionPanelGroups = useMemo(() => {
    const entries: CollectionEntry[] = [
      ...availableCollections.map((name) => ({ kind: "tag" as const, key: name, label: name, fullName: name })),
      ...smartCollections.map((sc) => ({ kind: "smart" as const, key: sc.id, label: sc.name, fullName: sc.name })),
    ];
    const top: CollectionEntry[] = [];
    const groups = new Map<string, CollectionEntry[]>();
    for (const e of entries) {
      const slash = e.fullName.indexOf("/");
      if (slash === -1) {
        top.push(e);
        continue;
      }
      const prefix = e.fullName.slice(0, slash);
      const suffix = e.fullName.slice(slash + 1);
      if (!groups.has(prefix)) groups.set(prefix, []);
      groups.get(prefix)!.push({ ...e, label: suffix });
    }
    top.sort((a, b) => a.label.localeCompare(b.label));
    const sortedGroups = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
    for (const [, children] of sortedGroups) children.sort((a, b) => a.label.localeCompare(b.label));
    return { top, groups: sortedGroups };
  }, [availableCollections, smartCollections]);

  const rows = useMemo(() => {
    let list = (viewingTrash ? trashedIds : activeIds).map((id) => datasets[id]);
    if (kindFilter !== "all") list = list.filter((d) => d.kind === kindFilter);
    if (collectionFilter !== "all") {
      if (collectionFilter.kind === "tag") {
        const name = collectionFilter.name;
        list = list.filter((d) => d.tags?.includes(name));
      } else {
        const scId = collectionFilter.id;
        list = list.filter((d) => (smartCollectionIdsByDatasetId.get(d.id) ?? []).includes(scId));
      }
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((d) => d.name.toLowerCase().includes(q));
    }
    const sorted = [...list];
    if (viewingTrash) sorted.sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
    else if (sortKey === "name") sorted.sort((a, b) => a.name.localeCompare(b.name));
    else if (sortKey === "size") {
      sorted.sort((a, b) => (versions[b.currentVersionId]?.stats.totalBytes ?? 0) - (versions[a.currentVersionId]?.stats.totalBytes ?? 0));
    } else {
      sorted.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return sorted;
  }, [viewingTrash, activeIds, trashedIds, datasets, kindFilter, collectionFilter, search, sortKey, versions, smartCollectionIdsByDatasetId]);

  const toggleSelected = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const switchView = useCallback((trash: boolean) => {
    setViewingTrash(trash);
    setSelected(new Set());
    setKindFilter("all");
    setCollectionFilter("all");
    setCollectionPanelOpen(false);
  }, []);

  const handleAddSelectedToCollection = useCallback(async () => {
    const name = await askText(
      availableCollections.length > 0 ? `Existing: ${availableCollections.join(", ")}. A new name creates the collection.` : "A new name creates the collection.",
      "",
      { title: `Add ${selected.size} dataset${selected.size === 1 ? "" : "s"} to which collection?`, placeholder: "Collection name", okLabel: "Add" },
    );
    const trimmed = name?.trim();
    if (!trimmed) return;
    void addDatasetsToCollection([...selected], trimmed).then(() => setSelected(new Set()));
  }, [selected, availableCollections, addDatasetsToCollection]);

  // Drag one row directly onto a manual collection in the picker panel — a real ergonomic
  // shortcut over "select + click Add to collection + type the name," calling the exact same
  // mutator. Smart collections aren't valid drop targets at all (their own row below never sets
  // onDrop) since their membership is a computed filter result, not a storable list a drop could
  // add to.
  const handleDropOnCollection = useCallback(
    (name: string) => {
      if (!draggedDatasetId) return;
      const id = draggedDatasetId;
      setDraggedDatasetId(null);
      setDragOverCollection(null);
      void addDatasetsToCollection([id], name);
    },
    [draggedDatasetId, addDatasetsToCollection],
  );

  const handleCreateSmartCollection = useCallback(() => {
    if (!projectId) return;
    const name = newSmartName.trim();
    if (!name) return;
    const filter = {
      ...(newSmartKind ? { kind: newSmartKind } : {}),
      ...(newSmartOrigin ? { origin: newSmartOrigin } : {}),
      ...(newSmartNameContains.trim() ? { nameContains: newSmartNameContains.trim() } : {}),
    };
    if (Object.keys(filter).length === 0) return; // matchesSmartCollectionFilter's own contract: an empty filter matches nothing
    void saveSmartCollection(projectId, { id: crypto.randomUUID(), name, filter, createdAt: Date.now() }).then(() => {
      refreshSmartCollections();
      setNewSmartOpen(false);
      setNewSmartName("");
      setNewSmartKind("");
      setNewSmartOrigin("");
      setNewSmartNameContains("");
    });
  }, [projectId, newSmartName, newSmartKind, newSmartOrigin, newSmartNameContains, refreshSmartCollections]);

  const handleDeleteSmartCollection = useCallback(
    (id: string) => {
      if (!projectId) return;
      void deleteSmartCollection(projectId, id).then(() => {
        refreshSmartCollections();
        setCollectionFilter((prev) => (prev !== "all" && prev.kind === "smart" && prev.id === id ? "all" : prev));
      });
    },
    [projectId, refreshSmartCollections],
  );

  // Reversible and instant — no confirmation dialog, matching the general convention that only
  // genuinely irreversible actions (the permanent delete below) warrant one.
  const handleTrashSelected = useCallback(async () => {
    // Trashing hides a dataset from every pipeline that uses it, so say which, once, rather than ask first.
    const used = projectId ? await findPipelinesUsing(projectId, [...selected].flatMap((id) => [id, ...(useDatasetStore.getState().versionIdsByDataset[id] ?? [])])).catch(() => []) : [];
    await trashDatasets([...selected]);
    setSelected(new Set());
    if (used.length > 0) toast({ title: "Pipelines use this dataset", description: describeDependents(used, { trashed: true }) });
  }, [selected, trashDatasets, projectId, toast]);

  const handleRestoreSelected = useCallback(async () => {
    await restoreDatasets([...selected]);
    setSelected(new Set());
  }, [selected, restoreDatasets]);

  const handleDeleteSelected = useCallback(async () => {
    setDeleting(true);
    try {
      await removeDatasets([...selected]);
      setSelected(new Set());
    } finally {
      setDeleting(false);
      setConfirmDeleteOpen(false);
    }
  }, [selected, removeDatasets]);

  if (!open) return null;

  const totalBytes = activeIds.reduce((sum, id) => sum + (versions[datasets[id].currentVersionId]?.stats.totalBytes ?? 0), 0);

  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-background">
      <div className="flex h-11 shrink-0 items-center gap-3 border-b border-studio-border px-4">
        <button type="button" onClick={onClose} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline" title="Back to DataHub">
          <ArrowLeft className="h-3 w-3" /> DataHub
        </button>
        <span className="text-muted-foreground/50">/</span>
        <span className="text-[13px] font-semibold">Library</span>
        <span className="text-xs text-muted-foreground">
          {activeIds.length} dataset{activeIds.length === 1 ? "" : "s"} · {formatBytes(totalBytes)}
        </span>
        <div className="flex-1" />
        {estimate && (
          <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
            <HardDrive className="h-3 w-3" />
            {formatBytes(estimate.usageBytes)} / {formatBytes(estimate.quotaBytes)}
          </div>
        )}
        <button
          type="button"
          onClick={onAddData}
          className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground"
        >
          <Plus className="h-3 w-3" /> Add data
        </button>
        <button type="button" onClick={onClose} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex items-center gap-2 border-b border-studio-border px-4 py-2">
        <div className="flex h-7 w-64 items-center gap-1.5 rounded-md border border-studio-border px-2 text-xs">
          <Search className="h-3 w-3 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search datasets…"
            className="w-full bg-transparent outline-none placeholder:text-muted-foreground"
          />
        </div>
        {!viewingTrash && (
          <>
            <button
              type="button"
              onClick={() => setKindFilter("all")}
              className={`rounded-full border px-2.5 py-1 text-[11px] ${kindFilter === "all" ? "border-primary/40 bg-primary/10 font-semibold text-primary" : "border-studio-border text-muted-foreground"}`}
            >
              All
            </button>
            {availableKinds.map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => setKindFilter(kind)}
                className={`rounded-full border px-2.5 py-1 text-[11px] capitalize ${kindFilter === kind ? "border-primary/40 bg-primary/10 font-semibold text-primary" : "border-studio-border text-muted-foreground"}`}
              >
                {kind}
              </button>
            ))}
            <div className="relative">
              <button
                type="button"
                onClick={() => setCollectionPanelOpen((v) => !v)}
                className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] ${collectionFilter !== "all" ? "border-primary/40 bg-primary/10 font-semibold text-primary" : "border-studio-border text-muted-foreground"}`}
              >
                Collections
                {collectionFilter !== "all" && (
                  <span className="max-w-[100px] truncate">
                    : {collectionFilter.kind === "tag" ? collectionFilter.name : smartCollections.find((s) => s.id === collectionFilter.id)?.name}
                  </span>
                )}
                <ChevronDown className="h-3 w-3" />
              </button>
              {collectionPanelOpen && (
                <div className="absolute left-0 top-full z-20 mt-1 w-[280px] rounded-md border border-studio-border bg-background p-2 shadow-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setCollectionFilter("all");
                      setCollectionPanelOpen(false);
                    }}
                    className={`w-full rounded px-2 py-1 text-left text-[11.5px] hover:bg-muted/50 ${collectionFilter === "all" ? "font-semibold text-primary" : ""}`}
                  >
                    All datasets
                  </button>
                  {collectionPanelGroups.top.length === 0 && collectionPanelGroups.groups.length === 0 && (
                    <div className="px-2 py-1 text-[11px] text-muted-foreground">No collections yet.</div>
                  )}
                  {collectionPanelGroups.top.map((entry) => (
                    <CollectionPickerRow
                      key={`${entry.kind}:${entry.key}`}
                      entry={entry}
                      isActive={collectionFilter !== "all" && collectionFilter.kind === entry.kind && (entry.kind === "tag" ? (collectionFilter as { kind: "tag"; name: string }).name === entry.key : (collectionFilter as { kind: "smart"; id: string }).id === entry.key)}
                      isDragOver={dragOverCollection === entry.fullName}
                      onSelect={() => {
                        setCollectionFilter(entry.kind === "tag" ? { kind: "tag", name: entry.key } : { kind: "smart", id: entry.key });
                        setCollectionPanelOpen(false);
                      }}
                      onDelete={entry.kind === "smart" ? () => handleDeleteSmartCollection(entry.key) : undefined}
                      onDragOver={entry.kind === "tag" ? () => setDragOverCollection(entry.fullName) : undefined}
                      onDragLeave={entry.kind === "tag" ? () => setDragOverCollection((p) => (p === entry.fullName ? null : p)) : undefined}
                      onDrop={entry.kind === "tag" ? () => handleDropOnCollection(entry.fullName) : undefined}
                    />
                  ))}
                  {collectionPanelGroups.groups.map(([prefix, children]) => (
                    <div key={prefix} className="mt-1">
                      <div className="px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground/70">{prefix}</div>
                      {children.map((entry) => (
                        <CollectionPickerRow
                          key={`${entry.kind}:${entry.key}`}
                          entry={entry}
                          indented
                          isActive={collectionFilter !== "all" && collectionFilter.kind === entry.kind && (entry.kind === "tag" ? (collectionFilter as { kind: "tag"; name: string }).name === entry.fullName : (collectionFilter as { kind: "smart"; id: string }).id === entry.key)}
                          isDragOver={dragOverCollection === entry.fullName}
                          onSelect={() => {
                            setCollectionFilter(entry.kind === "tag" ? { kind: "tag", name: entry.fullName } : { kind: "smart", id: entry.key });
                            setCollectionPanelOpen(false);
                          }}
                          onDelete={entry.kind === "smart" ? () => handleDeleteSmartCollection(entry.key) : undefined}
                          onDragOver={entry.kind === "tag" ? () => setDragOverCollection(entry.fullName) : undefined}
                          onDragLeave={entry.kind === "tag" ? () => setDragOverCollection((p) => (p === entry.fullName ? null : p)) : undefined}
                          onDrop={entry.kind === "tag" ? () => handleDropOnCollection(entry.fullName) : undefined}
                        />
                      ))}
                    </div>
                  ))}
                  <div className="mt-2 border-t border-studio-border pt-2">
                    {!newSmartOpen ? (
                      <button
                        type="button"
                        onClick={() => setNewSmartOpen(true)}
                        className="flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        <Sparkles className="h-3 w-3" /> New smart collection…
                      </button>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        <input
                          value={newSmartName}
                          onChange={(e) => setNewSmartName(e.target.value)}
                          placeholder="Name, e.g. vision/kaggle-imports"
                          className="w-full rounded border border-studio-border bg-transparent px-1.5 py-1 text-[11px] outline-none focus:border-primary/50"
                        />
                        <div className="flex gap-1.5">
                          <select
                            value={newSmartKind}
                            onChange={(e) => setNewSmartKind(e.target.value as Dataset["kind"] | "")}
                            className="min-w-0 flex-1 rounded border border-studio-border bg-background px-1 py-0.5 text-[10.5px]"
                          >
                            <option value="">any kind</option>
                            {(["tabular", "document", "manifest", "tensor", "geo"] as const).map((k) => (
                              <option key={k} value={k}>
                                {k}
                              </option>
                            ))}
                          </select>
                          <select
                            value={newSmartOrigin}
                            onChange={(e) => setNewSmartOrigin(e.target.value as Dataset["origin"] | "")}
                            className="min-w-0 flex-1 rounded border border-studio-border bg-background px-1 py-0.5 text-[10.5px]"
                          >
                            <option value="">any source</option>
                            {(Object.keys(ORIGIN_LABEL) as Dataset["origin"][]).map((o) => (
                              <option key={o} value={o}>
                                {ORIGIN_LABEL[o]}
                              </option>
                            ))}
                          </select>
                        </div>
                        <input
                          value={newSmartNameContains}
                          onChange={(e) => setNewSmartNameContains(e.target.value)}
                          placeholder="name contains… (optional)"
                          className="w-full rounded border border-studio-border bg-transparent px-1.5 py-1 text-[11px] outline-none focus:border-primary/50"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleCreateSmartCollection}
                            disabled={!newSmartName.trim() || (!newSmartKind && !newSmartOrigin && !newSmartNameContains.trim())}
                            className="rounded bg-primary px-2 py-1 text-[10.5px] font-semibold text-primary-foreground disabled:opacity-50"
                          >
                            Create
                          </button>
                          <button type="button" onClick={() => setNewSmartOpen(false)} className="text-[10.5px] text-muted-foreground hover:text-foreground">
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
        <div className="flex-1" />
        {selected.size > 0 && viewingTrash && (
          <>
            <button
              type="button"
              onClick={() => void handleRestoreSelected()}
              className="flex items-center gap-1.5 rounded-md border border-studio-border px-2.5 py-1 text-[11px] text-foreground hover:bg-muted"
            >
              <RotateCcw className="h-3 w-3" /> Restore {selected.size}
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              className="flex items-center gap-1.5 rounded-md border border-destructive/40 px-2.5 py-1 text-[11px] text-destructive hover:bg-destructive/10"
            >
              <Trash2 className="h-3 w-3" /> Delete {selected.size} forever
            </button>
          </>
        )}
        {selected.size > 0 && !viewingTrash && (
          <>
            <button
              type="button"
              onClick={handleAddSelectedToCollection}
              className="flex items-center gap-1.5 rounded-md border border-studio-border px-2.5 py-1 text-[11px] text-foreground hover:bg-muted"
            >
              <FolderPlus className="h-3 w-3" /> Add {selected.size} to collection…
            </button>
            <button
              type="button"
              onClick={() => void handleTrashSelected()}
              className="flex items-center gap-1.5 rounded-md border border-studio-border px-2.5 py-1 text-[11px] text-foreground hover:bg-muted"
            >
              <Trash2 className="h-3 w-3" /> Move {selected.size} to trash
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => switchView(!viewingTrash)}
          className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] ${viewingTrash ? "border-primary/40 bg-primary/10 font-semibold text-primary" : "border-studio-border text-muted-foreground"}`}
        >
          <Trash2 className="h-3 w-3" /> {viewingTrash ? "Back to library" : `Trash${trashedIds.length > 0 ? ` (${trashedIds.length})` : ""}`}
        </button>
        {!viewingTrash && (
          <select
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            className="h-7 rounded border border-studio-border bg-background px-2 text-[11px] font-mono"
          >
            <option value="recent">sort: recent</option>
            <option value="name">sort: name</option>
            <option value="size">sort: size</option>
          </select>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {rows.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
            {viewingTrash
              ? trashedIds.length === 0
                ? "Trash is empty."
                : "No trashed datasets match this filter."
              : activeIds.length === 0
                ? "No datasets yet, add data to get started."
                : "No datasets match this filter."}
          </div>
        ) : (
          <table className="w-full text-xs">
            <thead className="sticky top-0 border-b border-studio-border bg-muted/30 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="w-8 px-3 py-2 text-left"></th>
                <th className="px-2 py-2 text-left">name</th>
                <th className="px-2 py-2 text-left">type</th>
                <th className="px-2 py-2 text-left">rows / files</th>
                <th className="px-2 py-2 text-left">size</th>
                <th className="px-2 py-2 text-left">quality</th>
                <th className="px-2 py-2 text-left">source</th>
                <th className="px-2 py-2 text-left">status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => {
                const version = versions[d.currentVersionId];
                const statusMeta = version ? STATUS_META[version.status] : null;
                const q = quality[d.id];
                const isStructureManaged = !viewingTrash && version && version.primaryAssetPath == null;
                return (
                  <tr
                    key={d.id}
                    draggable={!viewingTrash}
                    onDragStart={() => setDraggedDatasetId(d.id)}
                    onDragEnd={() => setDraggedDatasetId(null)}
                    className={`border-b border-studio-border/60 hover:bg-muted/20 ${viewingTrash ? "" : "cursor-pointer"}`}
                    onClick={() => {
                      if (viewingTrash) return;
                      if (isStructureManaged) onOpenStructure(d.id);
                      else onOpenDataset(d.id);
                    }}
                  >
                    <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={selected.has(d.id)} onChange={() => toggleSelected(d.id)} />
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-primary/10 text-[10px] text-primary">
                          {KIND_ICON[d.kind]}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-medium">{d.name}</span>
                            {isStructureManaged && (
                              <span
                                className="shrink-0 rounded-full border border-primary/30 px-1.5 py-0 text-[9px] text-primary"
                                title="A multi-file dataset, click to open the Structure Manager"
                              >
                                structure
                              </span>
                            )}
                          </div>
                          {d.tags && d.tags.length > 0 && (
                            <div className="mt-0.5 flex flex-wrap gap-1">
                              {d.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-0 text-[9.5px] text-muted-foreground"
                                >
                                  {tag}
                                  {!viewingTrash && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void removeDatasetFromCollection(d.id, tag);
                                      }}
                                      title={`Remove from "${tag}"`}
                                      className="text-muted-foreground/60 hover:text-foreground"
                                    >
                                      ×
                                    </button>
                                  )}
                                </span>
                              ))}
                            </div>
                          )}
                          {!viewingTrash && (smartCollectionIdsByDatasetId.get(d.id) ?? []).length > 0 && (
                            <div className="mt-0.5 flex flex-wrap gap-1">
                              {(smartCollectionIdsByDatasetId.get(d.id) ?? []).map((scId) => {
                                const sc = smartCollections.find((s) => s.id === scId);
                                if (!sc) return null;
                                return (
                                  <span
                                    key={scId}
                                    title="Smart collection, computed live from its saved filter, not a stored membership"
                                    className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/5 px-1.5 py-0 text-[9.5px] text-primary/80"
                                  >
                                    <Sparkles className="h-2 w-2" /> {sc.name}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2 capitalize text-muted-foreground">{d.kind}</td>
                    <td className="px-2 py-2 font-mono text-[11px] text-muted-foreground">
                      {version?.stats.rowCount != null ? version.stats.rowCount.toLocaleString() : `${version?.stats.fileCount ?? 0} files`}
                    </td>
                    <td className="px-2 py-2 font-mono text-[11px] text-muted-foreground">{formatBytes(version?.stats.totalBytes ?? 0)}</td>
                    <td className="px-2 py-2">
                      {q != null ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenProfile(d.id);
                          }}
                          title="Open the full profile view"
                          className="flex items-center gap-1.5 hover:opacity-80"
                        >
                          <span className="inline-block h-1 w-10 overflow-hidden rounded-full bg-muted">
                            <span
                              className={`block h-full rounded-full ${q >= 90 ? "bg-success" : q >= 70 ? "bg-amber-500" : "bg-destructive"}`}
                              style={{ width: `${q}%` }}
                            />
                          </span>
                          <span className="font-mono text-[10.5px] text-muted-foreground underline-offset-2 hover:underline">{q}%</span>
                        </button>
                      ) : profilingDatasetIds.has(d.id) ? (
                        <span className="text-[10.5px] text-muted-foreground/60">profiling…</span>
                      ) : version?.primaryAssetPath && d.kind === "tabular" && !viewingTrash ? (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleProfileDataset(d, version);
                          }}
                          className="text-[10.5px] text-primary/70 underline-offset-2 hover:text-primary hover:underline"
                        >
                          Profile
                        </button>
                      ) : (
                        <span className="text-muted-foreground/60">-</span>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex flex-col items-start gap-1">
                        <span className="rounded-full border border-studio-border px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {ORIGIN_LABEL[d.origin]}
                        </span>
                        {d.origin === "kaggle_import" && !viewingTrash && (() => {
                          const status = kaggleUpdate[d.id];
                          if (status === "checking") {
                            return <span className="text-[9.5px] text-muted-foreground/70">checking…</span>;
                          }
                          if (!status) {
                            return (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleCheckKaggleUpdate(d, version);
                                }}
                                className="text-[9.5px] text-primary/70 underline-offset-2 hover:text-primary hover:underline"
                              >
                                check for updates
                              </button>
                            );
                          }
                          if (status.state === "update-available") {
                            return (
                              <span className="flex items-center gap-1.5">
                                <span title={status.reason} className="rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-0 text-[9.5px] text-amber-600 dark:text-amber-400">
                                 update available
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onReimportKaggle();
                                  }}
                                  className="text-[9.5px] text-primary/70 underline-offset-2 hover:text-primary hover:underline"
                                >
                                  import latest →
                                </button>
                              </span>
                            );
                          }
                          if (status.state === "up-to-date") {
                            return <span title={status.reason} className="text-[9.5px] text-success">✓ up to date</span>;
                          }
                          return <span title={status.reason} className="text-[9.5px] text-muted-foreground/70">can&apos;t check</span>;
                        })()}
                        {d.origin === "database" && version?.databaseRef && (
                          <span
                            title={`${version.databaseRef.engine} · connection ${version.databaseRef.connectionId}`}
                            className="max-w-[180px] truncate font-mono text-[9.5px] text-muted-foreground/70"
                          >
                            {version.databaseRef.engine} · {version.databaseRef.table}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-2">
                      {viewingTrash ? (
                        <span className="text-muted-foreground">trashed {formatRelativeTime(d.deletedAt)}</span>
                      ) : (
                        <div className="flex flex-col items-start gap-1">
                          {statusMeta && (
                            <span className="flex items-center gap-1.5">
                              <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.color}`} />
                              {statusMeta.label}
                            </span>
                          )}
                          {version?.primaryAssetPath && d.kind === "tabular" && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenSchema(d.id);
                              }}
                              title="Set column types, semantic types, and ML roles"
                              className="text-[9.5px] text-primary/70 underline-offset-2 hover:text-primary hover:underline"
                            >
                              {d.mlSchema ? "schema ✓" : "schema"}
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Permanently delete {selected.size} dataset{selected.size === 1 ? "" : "s"}?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes the selected dataset{selected.size === 1 ? "" : "s"} and all of their versions.
              There is no undo once deleted from trash. Anything still referencing them (PrepFlow, models) will break.
              <PipelineUsageNotice dependents={pipelinesUsingSelected} />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={() => void handleDeleteSelected()}
              className={buttonVariants({ variant: "destructive" })}
            >
              {deleting ? "Deleting…" : "Delete permanently"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
