"use client";

// Model Builder — draw a model as a graph of layers, train it, and take its code.
//
// This file is the view's edge with the rest of the Studio: which Data Hub dataset is bound, which
// runtime trains, and turning a paged dataset into a sample small enough to train on. The
// workspace itself is builder/BuilderCanvas.tsx.

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { BuilderCanvas, type CursorSource, type SharedDataset as BuilderSharedDataset } from "./builder/BuilderCanvas";
import { DatasetMenu, RuntimeMenu, VersionMenu } from "./builder/DatasetMenu";
import { RemoteRuntimeDialog } from "./runtime/RemoteRuntimeDialog";
import { openCursorForSource } from "@/lib/dataHub/cursor";
import { listDatasetVersions, readDatasetVersionSource, type DatasetVersionChoice } from "@/lib/dataHub/versionSource";
import { toBuilderDataset, type VersionInfo } from "@/lib/ml/builderDataset";
import type { DataHubCell, DataSource, DataRegistry } from "@/lib/dataHub/types";
import { getActiveProjectId, getAsset, setActiveAsset, subscribeProject, upsertAsset } from "@/lib/project-store";
import { useRemoteRuntimeStore } from "@/lib/runtime/remoteRuntimeStore";
import { requestOpenView } from "@/lib/studioNavigation";

// Cap on how many rows a cursor dataset materializes into — enough for real
// training without pulling an arbitrarily large file fully into memory.
const MATERIALIZE_SAMPLE_ROWS = 5000;

/** The canvas dataset for a source, or null for one that cannot be trained on as it is.
 *
 *  The Studio rebuilds its source objects on every project change — a graph autosave is one — but a
 *  dataset that has not changed keeps its row array. So the rows, not the source object, decide
 *  whether the conversion (a walk over every cell) is redone, and the canvas, which regenerates
 *  code whenever its dataset changes, is handed a new one only when there is one. */
function useBuilderDataset(source: DataSource | null | undefined, version?: VersionInfo): BuilderSharedDataset | null {
  const inline = source?.access === "inline" ? source : null;
  const shape = JSON.stringify([inline?.headers ?? null, inline?.modelMeta ?? null, inline?.mlSchema ?? null]);
  return useMemo(
    () => (inline ? toBuilderDataset(inline, version) : null),
    // `inline` itself is a new object on every project change; what it holds is listed instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inline?.id, inline?.versionId, inline?.name, inline?.rows, inline?.queryBacked, inline?.databaseToken, inline?.serverDatasetId, shape, version?.number, version?.current],
  );
}

interface ModelBuilderViewProps {
  onGenerateCode?: (code: string, filename?: string) => void;
  dataRegistry: DataRegistry;
  onDataRegistryChange: React.Dispatch<React.SetStateAction<DataRegistry>>;
  sharedDataset?: DataSource | null; // fallback prop
}

export function ModelBuilderView({
  onGenerateCode,
  dataRegistry,
  onDataRegistryChange,
  sharedDataset,
}: ModelBuilderViewProps) {
  const [materializing, setMaterializing] = useState(false);
  const [runtimeDialogOpen, setRuntimeDialogOpen] = useState(false);
  const remoteAttached = useRemoteRuntimeStore((state) => Boolean(state.config));
  const remoteStatus = useRemoteRuntimeStore((state) => state.status);
  const [runtimePreference, setRuntimePreference] = useState<"browser" | "remote" | null>(null);
  // Follow the global attachment until the user explicitly chooses a target for this module.
  // A disconnected kernel always falls back to the fully local browser path.
  const runtimeTarget: "browser" | "remote" =
    runtimePreference === "browser" || !remoteAttached ? "browser" : "remote";

  // A project with datasets always has an active one, so "no dataset" is this view's own choice:
  // it sets the active dataset aside for the builder without unsetting it for the Studio. The
  // choice is remembered for the project it was made in.
  const projectId = useSyncExternalStore(subscribeProject, getActiveProjectId, () => null);
  const [unboundIn, setUnboundIn] = useState<string | null>(null);
  const unbound = unboundIn !== null && unboundIn === projectId;

  // The dataset the Studio has chosen, at the version the Studio sees (its current one).
  const registrySource = unbound ? null : (dataRegistry.sources.find((s) => s.id === dataRegistry.activeId) ?? null);

  // ── Which version to train on ───────────────────────────────────────────────
  // Training reads the chosen dataset at the version picked here, the current one unless another is
  // chosen. The choice is this view's own: it never changes the dataset or what the rest of the Studio reads.
  const [pick, setPick] = useState<{ projectId: string; datasetId: string; versionId: string } | null>(null);
  const [listed, setListed] = useState<{ key: string; list: DatasetVersionChoice[] }>({ key: "", list: [] });
  const listKey = projectId && registrySource ? `${projectId}|${registrySource.id}|${registrySource.versionId ?? ""}` : "";
  useEffect(() => {
    if (!projectId || !registrySource) return;
    let cancelled = false;
    void listDatasetVersions(projectId, registrySource.id)
      .then((list) => !cancelled && setListed({ key: listKey, list }))
      .catch(() => !cancelled && setListed({ key: listKey, list: [] }));
    return () => {
      cancelled = true;
    };
    // Read again when the dataset gains a version (its current one changes), not on every project change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey]);
  const versionChoices = useMemo(() => (listed.key === listKey ? listed.list : []), [listed, listKey]);

  const wanted = pick && pick.projectId === projectId && registrySource && pick.datasetId === registrySource.id && pick.versionId !== registrySource.versionId ? pick : null;
  const wantedKey = wanted ? `${wanted.projectId}|${wanted.datasetId}|${wanted.versionId}` : "";
  const [read, setRead] = useState<{ key: string; source: DataSource | null } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    void readDatasetVersionSource(wanted.projectId, wanted.datasetId, wanted.versionId)
      .then((source) => !cancelled && setRead({ key: wantedKey, source }))
      .catch(() => !cancelled && setRead({ key: wantedKey, source: null }));
    return () => {
      cancelled = true;
    };
    // `wanted` is a new object each render; its key says whether it is a different choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKey]);
  const readNow = wanted && read && read.key === wantedKey ? read : null;
  const versionLoading = !!wanted && !readNow;
  const versionUnreadable = !!wanted && !!readNow && readNow.source === null;
  const activeSource = wanted ? (readNow?.source ?? null) : registrySource;

  const versionInfo = useMemo<VersionInfo>(
    () => ({ number: versionChoices.find((choice) => choice.id === activeSource?.versionId)?.versionNumber, current: versionChoices.find((choice) => choice.current)?.versionNumber }),
    [activeSource?.versionId, versionChoices],
  );

  // The canvas takes a dataset whose rows are resolved up front.
  const canvasDataset = useBuilderDataset(activeSource, versionInfo);
  const fallbackDataset = useBuilderDataset(unbound ? null : sharedDataset);

  const handleVersionChange = useCallback(
    (versionId: string) => {
      if (!projectId || !registrySource) return;
      setPick(versionId === registrySource.versionId ? null : { projectId, datasetId: registrySource.id, versionId });
    },
    [projectId, registrySource],
  );

  const handleDatasetChange = useCallback(
    (id: string | null) => {
      setPick(null);
      if (id === null) {
        setUnboundIn(getActiveProjectId());
        return;
      }
      setUnboundIn(null);
      onDataRegistryChange((prev) => ({ ...prev, activeId: id }));
      // The registry is rebuilt from the project on every project change, with the project's
      // active dataset as its own. A choice made only in the registry would not outlive the next
      // save — so it is made in the project as well.
      if (getAsset(id)) setActiveAsset("datasetId", id);
    },
    [onDataRegistryChange],
  );

  // Pulls up to MATERIALIZE_SAMPLE_ROWS rows of a cursor-backed dataset fully
  // into memory as a new inline dataset, so it becomes trainable — cursor
  // datasets themselves stay unsupported (the canvas needs rows/records
  // resolved up front, not paged on demand).
  const handleMaterializeSample = useCallback(async () => {
    if (!activeSource || activeSource.access !== "cursor") return;
    setMaterializing(true);
    try {
      const cursor = await openCursorForSource(activeSource);
      const sampleRows = await cursor.getSampleRows(
        Math.min(MATERIALIZE_SAMPLE_ROWS, cursor.totalRows),
      );
      const records: Record<string, DataHubCell>[] = sampleRows.map((row) => {
        const record: Record<string, DataHubCell> = {};
        cursor.headers.forEach((header, index) => {
          record[header] = row[index];
        });
        return record;
      });
      const id = `${activeSource.id}-sample-${Date.now().toString(36)}`;
      const name = `${activeSource.name} (sample)`;
      const source: DataSource = {
        access: "inline",
        id,
        name,
        headers: cursor.headers,
        rows: sampleRows,
        records,
        parsed: { headers: cursor.headers, rows: sampleRows },
        format: activeSource.format,
        formatId: activeSource.formatId,
        size: 0,
        addedAt: Date.now(),
      };
      upsertAsset({
        id,
        type: "dataSource",
        name,
        status: "ready",
        module: "dataHub",
        inputs: [activeSource.id],
        metadata: {
          format: activeSource.format,
          rowCount: sampleRows.length,
          columnCount: cursor.headers.length,
          dataset: source,
        },
      });
      onDataRegistryChange((prev) => ({
        sources: [source, ...prev.sources.filter((item) => item.id !== id)],
        activeId: id,
      }));
      setActiveAsset("datasetId", id);
      toast.success(`${name} is ready to train on: ${sampleRows.length.toLocaleString()} rows.`);
    } catch (err) {
      toast.error(
        `Could not materialize sample: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setMaterializing(false);
    }
  }, [activeSource, onDataRegistryChange]);

  const cursorSource = useMemo<CursorSource | null>(
    () =>
      activeSource?.access === "cursor"
        ? {
            name: activeSource.name,
            totalRows: activeSource.totalRows,
            sampleRows: MATERIALIZE_SAMPLE_ROWS,
            materializing,
            onMaterialize: () => void handleMaterializeSample(),
          }
        : null,
    [activeSource, handleMaterializeSample, materializing],
  );

  return (
    <>
      <BuilderCanvas
        onGenerateCode={onGenerateCode}
        // Only a dataset whose rows are in memory can be trained on.
        sharedDataset={canvasDataset ?? fallbackDataset}
        runtimeTarget={runtimeTarget}
        remoteRuntimeStatus={remoteStatus}
        cursorSource={cursorSource}
        datasetControl={
          <>
            <DatasetMenu
              sources={dataRegistry.sources}
              activeId={registrySource?.id ?? null}
              onChange={handleDatasetChange}
              onOpenDataHub={() => requestOpenView({ view: "data" })}
            />
            <VersionMenu
              choices={versionChoices}
              selectedId={wanted ? wanted.versionId : (registrySource?.versionId ?? null)}
              loading={versionLoading}
              unreadable={versionUnreadable}
              onChange={handleVersionChange}
            />
          </>
        }
        runtimeControl={
          <RuntimeMenu
            target={runtimeTarget}
            remoteAttached={remoteAttached}
            remoteStatus={remoteStatus}
            onChange={setRuntimePreference}
            onConnect={() => setRuntimeDialogOpen(true)}
          />
        }
      />
      <RemoteRuntimeDialog open={runtimeDialogOpen} onOpenChange={setRuntimeDialogOpen} />
    </>
  );
}
