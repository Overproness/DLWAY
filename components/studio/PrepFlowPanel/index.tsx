"use client";
// Side-effect import: registers every transform (registry.ts's registerTransform) on the main
// thread. Without this, the registry is only ever populated inside the preprocessing Web Worker
// (worker-entry.ts) — a separate JS realm — so every main-thread lookup (NodePalette's
// getAllTransforms(), StepNode's getTransform(), graphRunner's requireTransform()) sees an empty
// registry: the Nodes palette renders nothing, existing Step nodes silently render null, and
// Run throws "Unknown transform id".
import "../../../lib/ml/preprocessing/transforms/index";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "../../ui/button";
import { Badge } from "../../ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui/select";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "../../ui/resizable";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "../../ui/dropdown-menu";
import { Database, Loader2, Save, HardDriveDownload, Undo2, Redo2, Terminal, Workflow as WorkflowIcon, LayoutGrid, Crosshair } from "lucide-react";
import type { DataSource, ParsedDataset } from "../../../lib/dataHub/types";
import { usePrepFlowStore } from "../../../lib/ml/preprocessing/prepFlowStore";
import { useAttachedDatasetsBridge } from "../../../hooks/use-attached-datasets-bridge";
import { usePreprocessingWorker } from "../../../hooks/use-preprocessing-worker";
import { runGraph } from "../../../lib/ml/preprocessing/graph/graphRunner";
import { resolveDisplayNodeId } from "../../../lib/ml/preprocessing/graph/graphUtils";
import { isSourceNode } from "../../../lib/ml/preprocessing/graph/types";
import { serializeGraph } from "../../../lib/ml/preprocessing/graph/graphSerialization";
import { dataFrameToSchema } from "../../../lib/ml/preprocessing/graph/schemaAtNode";
import { flattenGraphToPipeline } from "../../../lib/ml/preprocessing/graph/flatten";
import { serializePrepFlow } from "../../../lib/ml/preprocessing/serialization";
import type { PreprocessingPipeline } from "../../../lib/ml/preprocessing/types";
import { getActiveProjectId, markDependentsStale, recordLineage, setActiveAsset, upsertAsset } from "../../../lib/project-store";
import { AddToPipelineMenu } from "../pipelines/AddToPipelineMenu";
import { stepForAsset, suggestedPipelineName } from "../../../lib/pipelines/operations/addToPipeline";
import { materializeStepOutput, nextVersionedName } from "../../../lib/dataHub/materialize";
import { DatasetBrowserPanel } from "./DatasetBrowserPanel";
import { PrepFlowCanvas } from "./canvas/PrepFlowCanvas";
import { OutlinePanel } from "./canvas/OutlinePanel";
import { NodeConfigPanel } from "./canvas/NodeConfigPanel";
import { PrepFlowGrid } from "./PrepFlowGrid";
import { StatusBar } from "./StatusBar";
import { PrepFlowEmptyState } from "./PrepFlowEmptyState";
import { useRemoteRuntimeStore } from "../../../lib/runtime/remoteRuntimeStore";
import { generatePrepFlowPython, PREPFLOW_REMOTE_RESULT_MARKER } from "../../../lib/ml/preprocessing/pythonCodeGenerator";
import { dfFromRecords } from "../../../lib/ml/preprocessing/types";
import { applyFileChanges, openWorkspaceFile } from "../../../lib/workspace-store";

interface PrepFlowPanelProps {
  activeDataset: DataSource | null;
  /** All Data Hub sources, attachable to this workflow as Source nodes. */
  availableDatasets?: DataSource[];
  /** Kept for caller compatibility (project asset restore) — the graph canvas is the sole
   *  authoring surface now, so this legacy linear pipeline shape is no longer loaded on open. */
  initialPipeline?: PreprocessingPipeline;
  /** Called with a serialized PrepFlowArtifact when Save flattens the active chain (see
   *  flatten.ts) for Model Builder's inference-replay path. */
  onSave?: (artifact: unknown) => void;
  /** Called with a new Data Hub DataSource when a node's output is materialized. */
  onMaterialize?: (source: DataSource) => void;
  onOpenDataHub?: () => void;
  onSampleLoaded?: (datasetId: string, parsed: ParsedDataset) => void;
}

/** Main PrepFlow tab shell — the canvas-first, drag-and-drop node-graph editor. Every attached
 *  dataset is an undeletable Source node; transforms are dropped from the palette (in
 *  DatasetBrowserPanel's "Nodes" tab) as unconfigured nodes and wired up by drawing connections;
 *  every node's full parameter set is edited through NodeConfigPanel. Replaces the old "Add
 *  Step" linear-ledger UX entirely. */
export function PrepFlowPanel({ activeDataset, availableDatasets, onSave, onMaterialize, onOpenDataHub }: PrepFlowPanelProps) {
  const {
    graph, ensureGraph, attachedDatasetIds, attachDataset, reconcileSourceNodes, nodeResults, setNodeResult,
    updateNodeData, setAvailableDatasets, runStatus, setRunStatus, runLog, appendLog, clearLog,
    undoGraph, redoGraph, graphPast, graphFuture, selectedNodeId, setTargetColumns,
  } = usePrepFlowStore();
  const [configNodeId, setConfigNodeId] = useState<string | null>(null);
  const closeConfigPanel = useCallback(() => setConfigNodeId(null), []);
  const [showLog, setShowLog] = useState(false);
  const [centerView, setCenterView] = useState<"canvas" | "grid">("canvas");
  const [materializing, setMaterializing] = useState(false);
  const remoteAttached = useRemoteRuntimeStore((state) => Boolean(state.config));
  const remoteStatus = useRemoteRuntimeStore((state) => state.status);
  const executeRemote = useRemoteRuntimeStore((state) => state.execute);
  const [runtimePreference, setRuntimePreference] = useState<"browser" | "remote" | null>(null);
  const runtimeTarget: "browser" | "remote" =
    runtimePreference === "browser" || !remoteAttached ? "browser" : "remote";
  // Off-thread execution for workerRequired:true nodes only (SMOTE, sentence embeddings, TF-IDF,
  // fuzzy clustering, …) — see graphRunner.ts's own header for exactly what this does and doesn't
  // cover. Booting the worker here (once, alongside the rest of this panel's own setup) rather
  // than lazily inside handleMaterialize means it's usually already `ready` by the time a user's
  // first Materialize click needs it, instead of eating that boot latency on the critical path.
  const { ready: workerReady, runTransformStep } = usePreprocessingWorker();

  useAttachedDatasetsBridge();

  useEffect(() => {
    ensureGraph();
  }, [ensureGraph]);

  useEffect(() => {
    setAvailableDatasets(availableDatasets ?? []);
  }, [availableDatasets, setAvailableDatasets]);

  // Every dataset already attached to the workflow auto-appears as a Source node (PLAN §3.1) —
  // the primary activeDataset gets attached on open so there's no manual "add dataset" step
  // required to get started.
  useEffect(() => {
    if (activeDataset && !attachedDatasetIds.includes(activeDataset.id)) {
      attachDataset(activeDataset.id, activeDataset.name);
    }
  }, [activeDataset, attachedDatasetIds, attachDataset]);

  // Defensive cleanup: collapses any duplicate/orphaned Source nodes back to exactly one per
  // attached dataset, and drops Source nodes for datasets Data Hub no longer has — see
  // reconcileSourceNodes' own comment for when this can otherwise happen. Re-runs on
  // availableDatasets too (not just attachedDatasetIds) since a dataset getting deleted in Data
  // Hub changes the former, not the latter.
  useEffect(() => {
    reconcileSourceNodes();
  }, [attachedDatasetIds, availableDatasets, reconcileSourceNodes]);

  const displayNodeId = useMemo(
    () => resolveDisplayNodeId(graph, selectedNodeId, nodeResults),
    [graph, selectedNodeId, nodeResults],
  );
  const displayResult = displayNodeId ? nodeResults[displayNodeId] : undefined;

  // Union of every attached Source node's resolved columns — populated by
  // useAttachedDatasetsBridge as soon as a dataset is attached, no Run required. Powers the
  // Target picker below without needing the user to run the graph first.
  const availableColumns = useMemo(() => {
    const names = new Set<string>();
    for (const datasetId of attachedDatasetIds) {
      const result = nodeResults[`source-${datasetId}`];
      if (result?.status === "ok") result.df.columns.forEach((c) => names.add(c.name));
    }
    return Array.from(names);
  }, [attachedDatasetIds, nodeResults]);

  const targetColumns = useMemo(() => graph?.targetColumns ?? [], [graph?.targetColumns]);
  const toggleTargetColumn = useCallback(
    (column: string) => {
      const next = targetColumns.includes(column)
        ? targetColumns.filter((c) => c !== column)
        : [...targetColumns, column];
      setTargetColumns(next);
    },
    [targetColumns, setTargetColumns],
  );

  const writeRemotePythonFiles = useCallback(() => {
    if (!graph) return null;
    const generated = generatePrepFlowPython(graph.nodes, graph.edges, nodeResults, graph.targetColumns);
    applyFileChanges({
      [generated.filename]: generated.code,
      [generated.requirementsFilename]: generated.requirements,
    });
    // Applying changes can also mirror them to a user-opened folder. Let the editor commit its
    // state before asking it to reveal the new file.
    window.setTimeout(() => openWorkspaceFile(generated.filename), 100);
    return generated;
  }, [graph, nodeResults]);

  const handleGeneratePython = useCallback(() => {
    const generated = writeRemotePythonFiles();
    if (!generated) return;
    if (generated.unsupportedTransformIds.length > 0) {
      appendLog(
        `Generated Python, but these browser-file transforms cannot run remotely: ${generated.unsupportedTransformIds.join(", ")}.`,
      );
    } else {
      appendLog(`Generated ${generated.filename} and ${generated.requirementsFilename}.`);
    }
  }, [appendLog, writeRemotePythonFiles]);

  const runRemoteGraph = useCallback(async () => {
    if (!graph) return;
    const generated = generatePrepFlowPython(graph.nodes, graph.edges, nodeResults, graph.targetColumns);
    if (generated.unsupportedTransformIds.length > 0) {
      throw new Error(
        `These steps read browser-only media files and must use Browser runtime: ${generated.unsupportedTransformIds.join(", ")}.`,
      );
    }
    appendLog("Sending native pandas/scikit-learn PrepFlow code to the attached kernel…");
    await new Promise<void>((resolve, reject) => {
      let output = "";
      let error = "";
      executeRemote(`${generated.executionPreamble}\n${generated.code}`, {
        onOutput(text) { output += text; },
        onError(text) { error += `${text}\n`; },
        onDone() {
          if (error.trim()) {
            reject(new Error(error.trim()));
            return;
          }
          const markerIndex = output.lastIndexOf(PREPFLOW_REMOTE_RESULT_MARKER);
          if (markerIndex < 0) {
            reject(new Error("The remote kernel finished without returning PrepFlow results."));
            return;
          }
          try {
            const humanOutput = output.slice(0, markerIndex).trim();
            if (humanOutput) humanOutput.split("\n").filter(Boolean).forEach(appendLog);
            const encoded = output.slice(markerIndex + PREPFLOW_REMOTE_RESULT_MARKER.length).trim().split(/\s/)[0];
            const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
            const payload = JSON.parse(new TextDecoder().decode(bytes)) as Record<
              string,
              { records?: unknown; log?: unknown }
            >;
            for (const [nodeId, value] of Object.entries(payload)) {
              if (!Array.isArray(value.records)) continue;
              setNodeResult(nodeId, {
                status: "ok",
                df: dfFromRecords(value.records as Record<string, unknown>[]),
                log: Array.isArray(value.log) ? value.log.map(String) : [],
              });
              updateNodeData(nodeId, { status: "executed", errorMessage: undefined });
            }
            resolve();
          } catch (reason) {
            reject(reason instanceof Error ? reason : new Error("Could not decode remote PrepFlow results."));
          }
        },
      }, 600_000);
    });
  }, [appendLog, executeRemote, graph, nodeResults, setNodeResult, updateNodeData]);

  const handleSave = () => {
    if (!graph || !displayNodeId || displayResult?.status !== "ok") return;

    // Computed unconditionally, outside the try/catch below: serializeGraph is a pure mapper over
    // already-valid in-memory nodes/edges and cannot fail the way flattenGraphToPipeline can (it
    // hard-throws for any multi-input/join/union node — see flatten.ts). Persisting this is what
    // lets a Pipelines "prepFlow.runGraph" adapter run this graph headlessly later, even for a
    // multi-source graph the legacy flatten path below can never produce a linear artifact for.
    const sourceNodes = graph.nodes.filter(isSourceNode);
    const serializedGraph = {
      ...serializeGraph(graph.nodes, graph.edges),
      outputNodeId: displayNodeId,
      targetColumns,
      primarySourceDatasetId: sourceNodes.length === 1 ? sourceNodes[0].data.datasetId : undefined,
    };

    let artifact: ReturnType<typeof serializePrepFlow> | undefined;
    let legacyInputDatasetId: string | undefined;
    try {
      const { pipeline, inputDatasetId, inputDatasetName } = flattenGraphToPipeline(graph, displayNodeId, graph.name);
      legacyInputDatasetId = inputDatasetId;
      const inputResult = nodeResults[`source-${inputDatasetId}`];
      const inputDf = inputResult?.status === "ok" ? inputResult.df : displayResult.df;
      const inputSchema = dataFrameToSchema(inputDf, inputDatasetId, inputDatasetName);
      const outputSchema = dataFrameToSchema(displayResult.df, inputDatasetId, `${inputDatasetName} output`);
      artifact = serializePrepFlow(pipeline, inputSchema, outputSchema, inputDf.rowCount, inputDatasetId, inputDatasetName);
    } catch (err) {
      // Multi-input (join/union) graphs can't flatten to the legacy linear format — no longer
      // fatal to Save: serializedGraph above already lets this workflow run headlessly from
      // Pipelines even without it, so only the legacy artifact (and Model Builder's inference-
      // replay path, which consumes it) is skipped, not the whole save.
      console.warn("PrepFlow Save: legacy flatten skipped:", err instanceof Error ? err.message : err);
    }

    const asset = upsertAsset({
      id: graph.id,
      type: "prepFlow",
      name: graph.name,
      status: "ready",
      module: "prepFlow",
      inputs: legacyInputDatasetId ? [legacyInputDatasetId] : attachedDatasetIds,
      // upsertAsset shallow-merges metadata into the existing asset, so a re-save whose graph no
      // longer flattens must clear a previously saved artifact explicitly — omitting the key would
      // leave the old one sitting next to a graph it no longer describes.
      metadata: artifact ? { artifact, graph: serializedGraph } : { artifact: undefined, graph: serializedGraph },
    });
    if (asset) {
      setActiveAsset("prepFlowId", asset.id);
      markDependentsStale(asset.id);
    }
    if (artifact) onSave?.(artifact);
  };

  // No separate "Run" step anymore (Option B) — Materialize always executes the whole graph
  // fresh first (so you're never saving a stale result from before your last param edit), the
  // computed result shows in the preview panel exactly like the old Run did, and only actually
  // persists once you confirm the dataset name below. Cancelling that prompt — or the graph
  // failing to run — bails out with nothing saved or changed.
  const handleMaterialize = async () => {
    if (!graph || materializing) return;
    setRunStatus("running");
    clearLog();
    try {
      if (runtimeTarget === "remote") {
        await runRemoteGraph();
      } else {
        await runGraph(graph.nodes, graph.edges, nodeResults, {
          onNodeResult: setNodeResult,
          onNodeStatus: (nodeId, status, errorMessage) => updateNodeData(nodeId, { status, errorMessage }),
        }, graph.targetColumns, { ready: workerReady, runTransformStep });
      }
      appendLog("Graph run complete.");
      setRunStatus("done");
    } catch (e) {
      appendLog(`Error: ${String(e)}`);
      setRunStatus("error");
      return;
    }

    // Read the just-written store state directly rather than the pre-run `nodeResults`/
    // `displayNodeId` closure above, which still reflect the graph as it was before this run.
    const freshResults = usePrepFlowStore.getState().nodeResults;
    const targetNodeId = resolveDisplayNodeId(graph, selectedNodeId, freshResults);
    const freshResult = targetNodeId ? freshResults[targetNodeId] : undefined;
    if (!targetNodeId || freshResult?.status !== "ok") {
      appendLog("Nothing to materialize, select a node with a successful result first.");
      return;
    }

    const node = graph.nodes.find((n) => n.id === targetNodeId);
    const baseName = node?.data.kind === "step" ? (node.data.label ?? node.data.transformId) : "prepflow_output";
    const existingNames = (availableDatasets ?? []).map((s) => s.name);
    const name = window.prompt("Name for the new dataset", nextVersionedName(baseName, existingNames));
    if (!name) return;
    setMaterializing(true);
    appendLog(`Materializing "${name}"…`);
    try {
      const newSource = await materializeStepOutput(freshResult.df, name, graph?.targetColumns);
      onMaterialize?.(newSource);
      // Auto-attach so the materialized output immediately shows up as a Source node on the
      // canvas too, not just in Data Hub — attachDataset only needs the id to exist in
      // attachedDatasetIds; the bridge resolves it once `availableDatasets` (pushed down from
      // Data Hub via the onMaterialize callback above) catches up on the next render.
      attachDataset(newSource.id, newSource.name);
      // id MUST match newSource.id — Data Hub's delete handler (DataHub.tsx::removeFile) looks
      // up the ProjectAsset by the DataSource's own id to clean it up when the dataset is
      // deleted; without this, upsertAsset mints an unrelated random id and the asset (plus its
      // lineage links) is orphaned in the project store forever on delete.
      //
      // blobKey + schema.headers MUST be present in metadata — components/studio/StudioShell.tsx's
      // dataSourceFromAsset() (the function that rebuilds dataRegistry.sources from
      // project.assets on every page load) requires both to reconstruct a DataSource; without
      // them it returns null and this asset is silently skipped, which is why materialized
      // datasets were disappearing on refresh even though their row data was already sitting in
      // OPFS under newSource.blobKey the whole time. Mirrors the metadata shape the normal Data
      // Hub ingest path writes (components/studio/StudioShell.tsx's upsertAsset call for uploaded files).
      const asset = upsertAsset({
        id: newSource.id,
        type: "dataset",
        name,
        status: "ready",
        module: "prepFlow",
        inputs: attachedDatasetIds,
        metadata: {
          origin: "preprocessing_output",
          workflowId: graph?.id,
          format: newSource.format,
          blobKey: newSource.blobKey,
          schema: { headers: newSource.headers },
          rowCount: freshResult.df.rowCount,
          columnCount: freshResult.df.columns.length,
          size: newSource.size,
          // Set only when the dataset was large enough to also be mirrored to
          // .dlway/datasets/<projectId>/ on disk — see DATASET_DISK_PERSIST_THRESHOLD_BYTES.
          diskPath: newSource.diskPath,
          // Set only when materializeStepOutput() also spilled the full rows to a second
          // "inline-spill-<id>" OPFS blob (shouldSpillInline). Without persisting this, that
          // blob's key existed only on the in-memory newSource object for this session — the
          // reconstructed DataSource on the next project load had no way to know it existed,
          // so DataHub.tsx's removeFile() could never find it to delete, and it leaked in OPFS
          // forever even after the dataset itself was removed.
          inlineSpillKey: newSource.inlineSpillKey,
          // Target column(s) picked in the toolbar above, plus a deterministic image shape from
          // an Image Resize step — reconstructed by dataSourceFromAsset() so Model Builder can
          // read newSource.modelMeta again after a project reload (see lib/dataHub/types.ts).
          modelMeta: newSource.modelMeta,
        },
      });
      if (asset) recordLineage(attachedDatasetIds, asset.id);
      appendLog(`Materialized "${name}": ${freshResult.df.rowCount.toLocaleString()} row(s).`);
    } catch (err) {
      appendLog(`Error materializing "${name}": ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setMaterializing(false);
    }
  };

  if (!activeDataset) {
    return <PrepFlowEmptyState onOpenDataHub={onOpenDataHub} />;
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-studio-bg">
      <div className="flex flex-wrap items-center gap-2 border-b border-studio-border bg-studio-panel px-3 py-2">
        <span className="text-sm font-semibold">PrepFlow</span>
        {runStatus === "running" && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" />
            Running
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Select
            value={runtimeTarget}
            onValueChange={(value) => setRuntimePreference(value as "browser" | "remote")}
          >
            <SelectTrigger className="h-7 w-[174px] text-xs" aria-label="PrepFlow execution runtime">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="browser">Browser · JavaScript</SelectItem>
              <SelectItem value="remote" disabled={!remoteAttached}>
                {remoteAttached ? "Jupyter · Python" : "Jupyter · connect first"}
              </SelectItem>
            </SelectContent>
          </Select>
          {runtimeTarget === "remote" && (
            <Button
              size="sm"
              variant="outline"
              onClick={handleGeneratePython}
              disabled={!graph || remoteStatus === "running"}
              className="gap-1.5"
              title="Generate inspectable pandas/scikit-learn code and its requirements file"
            >
              <Terminal className="h-3.5 w-3.5" />
              Python
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={undoGraph} disabled={graphPast.length === 0} className="h-7 w-7 p-0" title="Undo">
            <Undo2 className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="ghost" onClick={redoGraph} disabled={graphFuture.length === 0} className="h-7 w-7 p-0" title="Redo">
            <Redo2 className="h-3.5 w-3.5" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                title="Mark the prediction target column(s), feeds stratified split, SMOTE, target encoding, and Model Builder's Output node(s)"
              >
                <Crosshair className="w-3.5 h-3.5" />
                {targetColumns.length === 0
                  ? "Target"
                  : targetColumns.length === 1
                    ? `Target: ${targetColumns[0]}`
                    : `Targets: ${targetColumns.length}`}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
              <DropdownMenuLabel>Prediction target column(s)</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {availableColumns.length === 0 ? (
                <div className="px-2 py-1.5 text-xs text-muted-foreground">
                  No columns resolved yet, attach or run a dataset first.
                </div>
              ) : (
                availableColumns.map((column) => (
                  <DropdownMenuCheckboxItem
                    key={column}
                    checked={targetColumns.includes(column)}
                    onCheckedChange={() => toggleTargetColumn(column)}
                    onSelect={(e) => e.preventDefault()}
                  >
                    {column}
                  </DropdownMenuCheckboxItem>
                ))
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            size="sm"
            variant="outline"
            onClick={handleSave}
            disabled={displayResult?.status !== "ok"}
            className="gap-1.5"
            title="Save the active chain as a Model Builder-compatible preprocessing artifact"
          >
            <Save className="w-3.5 h-3.5" />
            Save
          </Button>
          {getActiveProjectId() && graph && (
            <AddToPipelineMenu
              projectId={getActiveProjectId()!}
              what="this workflow"
              label="Add to pipeline"
              suggestedName={suggestedPipelineName(graph.name)}
              unavailable="Save the workflow first, then add it."
              step={() => stepForAsset(getActiveProjectId()!, "prepFlow", graph.id)}
            />
          )}
          <Button
            size="sm"
            onClick={handleMaterialize}
            disabled={!graph || runStatus === "running" || materializing || (runtimeTarget === "remote" && remoteStatus !== "ready")}
            className="gap-1.5"
            title={runtimeTarget === "remote" ? "Run native Python on the attached kernel and save the result" : "Run the full graph in the browser and save the result"}
          >
            {runStatus === "running" || materializing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <HardDriveDownload className="w-3.5 h-3.5" />
            )}
            {runStatus === "running"
              ? "Running…"
              : materializing
                ? "Materializing…"
                : runtimeTarget === "remote"
                  ? "Run on Jupyter"
                  : "Materialize"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setShowLog((v) => !v)}
            className={`gap-1.5 ${showLog ? "bg-muted" : ""}`}
          >
            <Terminal className="w-3.5 h-3.5" />
            Log
            {runLog.length > 0 && <Badge variant="secondary" className="h-4 px-1 text-[10px]">{runLog.length}</Badge>}
          </Button>
        </div>
      </div>

      {activeDataset.queryBacked && (
        <div className="mx-3 mt-2 flex items-center gap-1.5 rounded border border-dashed border-studio-border px-2 py-1 text-xs text-muted-foreground">
          <Database className="h-3 w-3" />
          Using a preview sample from the database for PrepFlow previews.
        </div>
      )}

      <ResizablePanelGroup direction="horizontal" className="min-h-0 flex-1 overflow-hidden">
        <ResizablePanel id="dataset-browser" order={1} defaultSize={18} minSize={12} maxSize={30}>
          <DatasetBrowserPanel activeDataset={activeDataset} onOpenDataHub={onOpenDataHub} />
        </ResizablePanel>
        <ResizableHandle withHandle />

        <ResizablePanel id="prepflow-center" order={2} minSize={30}>
        <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex flex-shrink-0 items-center justify-between border-b border-studio-border bg-studio-panel px-3 py-1.5">
            <div className="inline-flex rounded-md border border-studio-border p-0.5">
              <Button
                size="sm"
                variant={centerView === "canvas" ? "secondary" : "ghost"}
                className="h-6 gap-1 px-2 text-xs"
                onClick={() => setCenterView("canvas")}
              >
                <WorkflowIcon className="h-3 w-3" /> Canvas
              </Button>
              <Button
                size="sm"
                variant={centerView === "grid" ? "secondary" : "ghost"}
                className="h-6 gap-1 px-2 text-xs"
                onClick={() => setCenterView("grid")}
              >
                <LayoutGrid className="h-3 w-3" /> Grid
              </Button>
            </div>
          </div>

          {/* Only one of Canvas/Grid is mounted at a time — React Flow does no work while
             hidden, and the tab switch is a clean unmount/remount rather than a display:none
             toggle, which is what keeps this feeling snappy instead of laggy. */}
          <div className="min-h-0 flex-1 overflow-hidden">
            {centerView === "canvas" ? (
              <PrepFlowCanvas onOpenNodeConfig={setConfigNodeId} />
            ) : (
              <PrepFlowGrid />
            )}
          </div>

          {showLog && (
            <div className="h-32 flex-shrink-0 overflow-auto border-t border-studio-border bg-studio-bg p-2">
              {runLog.length === 0 ? (
                <p className="text-xs text-muted-foreground">No log entries yet. Click Materialize first.</p>
              ) : (
                <div className="space-y-0.5 font-mono text-xs">
                  {runLog.map((line, i) => (
                    <p key={i} className={line.startsWith("Error") ? "text-red-600" : ""}>{line}</p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        </ResizablePanel>

        <ResizableHandle withHandle />
        <ResizablePanel id="outline" order={3} defaultSize={20} minSize={14} maxSize={34}>
          <OutlinePanel onOpenNodeConfig={setConfigNodeId} />
        </ResizablePanel>
      </ResizablePanelGroup>

      <NodeConfigPanel nodeId={configNodeId} onClose={closeConfigPanel} />
      <StatusBar />
    </div>
  );
}
