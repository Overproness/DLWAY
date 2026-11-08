"use client";

// Model Builder's workspace: a model drawn as a graph of layers, and trained from it.
//
// The frame is quiet — a header, the canvas with the model's name on it, a one-line dock — and
// everything dense is one step away: the layer rail to browse and drag from, the inspector for the
// selected layer, and the dock's tabs for the run, the per-layer resources, the problems and the
// generated code.
//
// State lives in two hooks: useBuilderGraph (the graph, its history, what the project stores, the
// generated code) and useTrainingRun (the run on the Studio's one runner). This file lays the
// pieces out and wires what a person does to those hooks; each piece is its own file beside it.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ReactFlowProvider, useReactFlow, useViewport } from "@xyflow/react";
import { Boxes, Braces, Code2, ListPlus, Lock, Map as MapIcon, Maximize, Minus, PanelLeftOpen, Play, Plus, Redo2, SlidersHorizontal, Square, Undo2, Unlock } from "lucide-react";
import { toast } from "sonner";
import { AddToPipelineMenu } from "@/components/studio/pipelines/AddToPipelineMenu";
import { stepForAsset, suggestedPipelineName } from "@/lib/pipelines/operations/addToPipeline";
import { readSavedModel } from "@/lib/ml/readSavedModel";
import { builderRunContext, modelNameForVersion } from "@/lib/ml/runContext";
import { enqueueTraining } from "@/lib/studio/trainingQueue";
import { assertDatasetAvailable } from "@/lib/dataHub/dependencies";
import { getActiveProject } from "@/lib/project-store";
import { OPEN_VIEW_EVENT, consumeOpenViewRequest, peekOpenViewRequest, requestOpenView, type OpenViewRequest } from "@/lib/studioNavigation";
import { cn } from "@/lib/utils";
import { applyFileChanges, requestSavedModels } from "@/lib/workspace-store";
import { useCanvasToolShortcuts } from "../canvas/canvasTool";
import { CanvasToolSwitch } from "../canvas/CanvasToolSwitch";
import { useCanvasClipboard, writeClipboardText } from "../canvas/useCanvasClipboard";
import { formatBytes, formatCompact, plural } from "../datahub/ui/format";
import { Callout, HubButton } from "../datahub/ui/hub";
import { CLASSICAL_ALGORITHM_TYPES } from "./classicalCodeGenerator";
import { outputHeadConfig } from "./datasetHints";
import { DesignMenu } from "./DesignMenu";
import { DOCK_MAX_HEIGHT, DOCK_MIN_HEIGHT, Dock, type DockState, type DockTab } from "./Dock";
import { EmptyCanvas } from "./EmptyCanvas";
import { FlowCanvas, type NodeView } from "./FlowCanvas";
import { findTail } from "./graph";
import { Inspector } from "./Inspector";
import { LayerRail } from "./LayerRail";
import { getLayerDef, isFrozen } from "./layerRegistry";
import { FIT_VIEW, formatShape, isAnnotation, nodeSummary, nodeTitle } from "./nodeMeta";
import { QuickAdd, type QuickAddTarget } from "./QuickAdd";
import { Suggestions, type CursorSource } from "./Suggestions";
import { JsonDialog, PreTrainDialog, TrainingDialog, type JsonMode, type MemoryCheckInfo } from "./dialogs";
import { fixesToFit, memoryWithFixes, suggestMemoryFixes, type MemoryFix } from "./memoryEstimate";
import type { RemoteRuntimeStatus, RuntimeTarget, SharedDataset } from "./types";
import { ExportPortableDialog } from "@/components/studio/portable/ExportPortableDialog";
import { PortabilityBadge } from "./PortabilityBadge";
import { useActiveDesign } from "./useActiveDesign";
import { Floating, MOD_KEY, ToolButton, ToolDivider, readStored, writeStored } from "./ui";
import { isHubType } from "./hubGraph";
import { useBuilderGraph, type Generated, type HeadSummary, type HubSummary } from "./useBuilderGraph";
import { useSavedModels } from "./useStartingModel";
import { useTrainingRun } from "./useTrainingRun";
import type { GraphProblem } from "./validation";

// The graph's types are used across the Studio (code generators, pipelines, tests) under this
// module's name.
export type { BuilderNodeData, Connection, SharedDataset } from "./types";
export type { CursorSource } from "./Suggestions";

const RAIL_KEY = "dlway:builder:rail";
const MINIMAP_KEY = "dlway:builder:minimap";
const DOCK_KEY = "dlway:builder:dock";

const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
const isDockState = (value: unknown): value is DockState => {
  const state = value as Partial<DockState> | null;
  return !!state && typeof state.open === "boolean" && typeof state.height === "number" && ["run", "runs", "resources", "problems", "code", "compare", "explain", "tune"].includes(String(state.tab));
};

interface BuilderCanvasProps {
  onGenerateCode?: (code: string, filename?: string) => void;
  sharedDataset?: SharedDataset | null;
  runtimeTarget?: RuntimeTarget;
  remoteRuntimeStatus?: RemoteRuntimeStatus;
  /** The view's own header controls: which dataset, which runtime. */
  datasetControl?: ReactNode;
  runtimeControl?: ReactNode;
  /** The selected source, when it is read in pages and so cannot be trained on as it is. */
  cursorSource?: CursorSource | null;
}

export function BuilderCanvas(props: BuilderCanvasProps) {
  return (
    <ReactFlowProvider>
      <Workspace {...props} />
    </ReactFlowProvider>
  );
}

/** How a Hugging Face block's card reads: the model's size, what its adapter trains, and the band over a frozen backbone. For a head on an
 *  encoder the Pretrained model is the frozen backbone, and its card says how many numbers it makes of a text. */
function hubCard(type: string, hub: HubSummary | null, head: HeadSummary | null): { shape: string | null; note?: string; band?: string } | null {
  if (head && isHubType(type)) {
    if (type !== "hf_pretrained") return { shape: null };
    // The note shares a column with the title, so it is short; the band says "frozen", and the status line the encoder's size.
    return { shape: head.dimension ? String(head.dimension) : null, note: "per text", band: "Frozen backbone" };
  }
  if (!hub || !isHubType(type)) return null;
  if (type === "hf_pretrained") return { shape: hub.parameters ? formatCompact(hub.parameters) : null, ...(hub.parameters ? { note: "parameters" } : null), ...(hub.hasAdapter ? { band: "Frozen backbone" } : null) };
  if (type === "hf_lora" && hub.figures) {
    const trainable = hub.figures.trainable ?? hub.figures.lora;
    const share = hub.parameters ? (trainable / hub.parameters) * 100 : null;
    return { shape: `${hub.figures.trainable === null ? "≥" : ""}${formatCompact(trainable)}`, note: share !== null ? `${share < 10 ? share.toFixed(1) : Math.round(share)}% trainable` : "trainable" };
  }
  return { shape: null };
}

function BuilderMark() {
  return (
    <span aria-hidden className="hub-gradient grid h-6 w-6 shrink-0 place-items-center rounded-[7px] text-primary-foreground">
      <Boxes className="h-3.5 w-3.5" />
    </span>
  );
}

// A leaf of its own, so only this readout follows every pan and zoom frame.
function ZoomReadout() {
  const { zoom } = useViewport();
  return <span className="w-10 text-center font-mono text-[11px] tabular-nums text-muted-foreground">{Math.round(zoom * 100)}%</span>;
}

function Workspace({ onGenerateCode, sharedDataset, runtimeTarget = "browser", remoteRuntimeStatus = "disconnected", datasetControl, runtimeControl, cursorSource }: BuilderCanvasProps) {
  const dataset = sharedDataset ?? null;
  const { fitView, zoomIn, zoomOut, getNode, setCenter, getZoom } = useReactFlow();
  const training = useTrainingRun();
  const [canvas, setCanvas] = useState<HTMLDivElement | null>(null);
  const b = useBuilderGraph({ dataset, runtimeTarget, onGenerateCode, runLocked: training.active, canvas });
  const root = useRef<HTMLDivElement>(null);
  useCanvasToolShortcuts(canvas);

  // "Export portable project" from the command palette: this view opens the dialog, since it holds the model as drawn and the dataset it is bound to.
  const { graphId } = useActiveDesign();
  const [exportOpen, setExportOpen] = useState(() => peekOpenViewRequest("model")?.tab === "portable-export");
  useEffect(() => {
    if (peekOpenViewRequest("model")?.tab === "portable-export") consumeOpenViewRequest("model");
    const onRequest = (event: Event) => {
      const request = (event as CustomEvent<OpenViewRequest>).detail;
      if (request?.view !== "model" || request.tab !== "portable-export") return;
      consumeOpenViewRequest("model");
      setExportOpen(true);
    };
    window.addEventListener(OPEN_VIEW_EVENT, onRequest);
    return () => window.removeEventListener(OPEN_VIEW_EVENT, onRequest);
  }, []);

  const [railOpen, setRailOpen] = useState(() => readStored(RAIL_KEY, true, isBoolean));
  const [showMinimap, setShowMinimap] = useState(() => readStored(MINIMAP_KEY, false, isBoolean));
  const [dock, setDockState] = useState<DockState>(() => {
    const stored = readStored<DockState>(DOCK_KEY, { open: false, tab: "run", height: 264 }, isDockState);
    return { ...stored, open: false, height: Math.max(DOCK_MIN_HEIGHT, Math.min(DOCK_MAX_HEIGHT, stored.height)) };
  });
  const [trainingOpen, setTrainingOpenState] = useState(false);
  const savedModels = useSavedModels();
  // The project folder's models are only known once the editor has been asked, so it is asked when the
  // person opens the settings in which they can choose one.
  const setTrainingOpen = useCallback((open: boolean) => {
    setTrainingOpenState(open);
    if (open) requestSavedModels();
  }, []);
  const [jsonMode, setJsonMode] = useState<JsonMode | null>(null);
  const [preTrainOpen, setPreTrainOpen] = useState(false);
  const [quickAdd, setQuickAdd] = useState<QuickAddTarget | null>(null);

  const setDock = useCallback((next: DockState) => {
    setDockState(next);
    writeStored(DOCK_KEY, next);
  }, []);
  const openDock = useCallback(
    (tab: DockTab) => {
      setDockState((current) => {
        const next = { ...current, open: true, tab };
        writeStored(DOCK_KEY, next);
        return next;
      });
    },
    [],
  );
  const toggleRail = useCallback((open: boolean) => {
    setRailOpen(open);
    writeStored(RAIL_KEY, open);
  }, []);
  // The rail is memoized; what it is handed keeps its identity between renders.
  const foldRail = useCallback(() => toggleRail(false), [toggleRail]);

  const remoteUnavailable = runtimeTarget === "remote" && remoteRuntimeStatus !== "ready";
  const empty = b.nodes.length === 0;
  const { nodes, connections, selected, estimate, reachable, problems, portability, overBudget } = b;
  const codeFilename = runtimeTarget === "remote" ? "generated_model.py" : "generated_model.js";
  const classical = useMemo(() => {
    const node = nodes.find((candidate) => CLASSICAL_ALGORITHM_TYPES.has(candidate.type));
    return node ? (getLayerDef(node.type)?.label ?? node.type) : null;
  }, [nodes]);

  // ── What the canvas draws ─────────────────────────────────────────────────
  const view = useMemo<NodeView[]>(() => {
    const chosen = new Set(selected);
    const worst = new Map<string, "error" | "warning">();
    for (const problem of problems) {
      if (problem.nodeId && (problem.severity === "error" || !worst.has(problem.nodeId))) worst.set(problem.nodeId, problem.severity);
    }
    const unportable = new Map<string, string>();
    for (const blocker of portability.blockers) if (blocker.nodeId && !unportable.has(blocker.nodeId)) unportable.set(blocker.nodeId, blocker.message);
    return nodes.map((node) => {
      const def = getLayerDef(node.type);
      const layer = estimate?.perLayerParams.get(node.id);
      // A shape means something for a layer an Input reaches that passes a tensor on (or is an Output head).
      const measured = !!def && !!layer && reachable.has(node.id) && def.category !== "Utility" && def.category !== "Loss" && def.category !== "Optimizer";
      const kind = node.type === "comment" ? "note" : node.type === "group_box" ? "frame" : "layer";
      const hubData = hubCard(node.type, b.hub, b.head);
      return {
        id: node.id,
        kind,
        x: node.x,
        y: node.y,
        selected: chosen.has(node.id),
        data: {
          nodeType: node.type,
          title: nodeTitle(node),
          summary: nodeSummary(node.type, node.config),
          shape: hubData ? hubData.shape : measured ? formatShape(layer.outputShape) : null,
          params: !hubData && measured ? layer.params : null,
          ...(hubData?.note ? { note: hubData.note } : null),
          ...(hubData?.band ? { band: hubData.band } : null),
          problem: worst.get(node.id) ?? null,
          ...(isFrozen(node) ? { frozen: true } : null),
          ...(unportable.has(node.id) ? { unportable: unportable.get(node.id) } : null),
          ...(node.type === "input" ? { dataset } : null),
          ...(kind === "frame"
            ? { width: Math.max(100, Math.min(2000, Number(node.config.width) || 400)), height: Math.max(100, Math.min(2000, Number(node.config.height) || 300)) }
            : null),
        },
      };
    });
  }, [b.head, b.hub, dataset, estimate, nodes, portability, problems, reachable, selected]);

  // ── Selection ─────────────────────────────────────────────────────────────
  const { select, updateConfig } = b;
  const showNode = useCallback(
    (id: string) => {
      select([id]);
      const node = getNode(id);
      if (node) void setCenter(node.position.x + (node.measured?.width ?? 224) / 2, node.position.y + (node.measured?.height ?? 56) / 2, { zoom: Math.max(getZoom(), 0.8), duration: 240 });
    },
    [getNode, getZoom, select, setCenter],
  );
  const applyFix = useCallback(
    (problem: GraphProblem) => {
      if (!problem.fix) return;
      updateConfig(problem.fix.nodeId, { [problem.fix.key]: problem.fix.value });
    },
    [updateConfig],
  );

  const single = selected.length === 1 ? nodes.find((node) => node.id === selected[0]) : undefined;
  const singleInput = single ? connections.find((connection) => connection.toNode === single.id) : undefined;

  // ── Adding ────────────────────────────────────────────────────────────────
  const { addLayer, addLayers, insertLayer, loadTemplate, readOnly } = b;
  const openQuickAdd = useCallback(() => {
    if (readOnly) return;
    // Say where the layer will go before it is chosen: after the selection, else the model's end.
    const chosen = selected.length === 1 ? nodes.find((node) => node.id === selected[0]) : undefined;
    const anchor = chosen && (getLayerDef(chosen.type)?.outputs ?? 0) > 0 ? chosen : findTail({ nodes, connections });
    setQuickAdd({ kind: "append", after: anchor ? nodeTitle(anchor) : null });
  }, [connections, nodes, readOnly, selected]);
  const insertOn = useCallback(
    (connectionId: string) => {
      const connection = connections.find((candidate) => candidate.id === connectionId);
      const from = connection && nodes.find((node) => node.id === connection.fromNode);
      const to = connection && nodes.find((node) => node.id === connection.toNode);
      if (from && to) setQuickAdd({ kind: "insert", connectionId, between: [nodeTitle(from), nodeTitle(to)] });
    },
    [connections, nodes],
  );
  const addAt = useCallback((position: { x: number; y: number }) => setQuickAdd({ kind: "at", position }), []);
  const chooseLayer = (layer: string, target: QuickAddTarget) => {
    if (target.kind === "insert") insertLayer(target.connectionId, layer);
    else if (target.kind === "at") addLayer(layer, { position: target.position });
    else addLayer(layer);
    setQuickAdd(null);
  };
  const dropLayer = useCallback((layer: string, position: { x: number; y: number }) => addLayer(layer, { position }), [addLayer]);
  const addFromRail = useCallback((layer: string) => addLayer(layer), [addLayer]);

  // ── Training ──────────────────────────────────────────────────────────────
  const { generate, pinned, persist: persistGraph, prepareHeadRun } = b;
  const { start, starting } = training;
  const running = training.run.running;
  // A Hugging Face graph is written as a script and run elsewhere: there is nothing here to train.
  const hubGraph = !!b.hub;
  // A head on an encoder trains in the browser whatever the runtime is set to: its code is TF.js, and the encoder runs on this page. First the
  // encoder reads the texts (downloaded the first time), which takes a moment and is said as it goes.
  const [embedding, setEmbedding] = useState<string | null>(null);
  const canTrain = !pinned && !empty && !(remoteUnavailable && !b.head) && !running && !training.busyElsewhere && !starting && !hubGraph && !embedding;

  const train = useCallback(
    async (confirmed: boolean) => {
      if (!canTrain) return;
      const blocked = problems.some((problem) => problem.severity === "error" || problem.fails) || (estimate?.warnings.length ?? 0) > 0 || !dataset || overBudget;
      if (blocked && !confirmed) {
        setPreTrainOpen(true);
        return;
      }
      const projectId = getActiveProject()?.id;
      try {
        if (!projectId || !dataset?.datasetId) throw new Error("Choose an available dataset before training.");
        await assertDatasetAvailable(projectId, dataset.datasetId, dataset.versionId);
        if (getActiveProject()?.id !== projectId) throw new Error("The project changed. Start training again in the current project.");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "The training dataset is unavailable.");
        return;
      }
      // Trained on an older version of the dataset, the model is named for it (modelNameForVersion).
      const runModelName = modelNameForVersion(b.training.modelName, dataset?.versionNumber, dataset?.currentVersionNumber);
      const nameOverride = runModelName === b.training.modelName ? undefined : { modelName: runModelName };
      let generated: Generated;
      let runDataset: typeof dataset = dataset;
      if (b.head) {
        const progress = toast.loading("Loading the encoder…");
        setEmbedding("Reading the texts…");
        const prepared = await prepareHeadRun((phase) => {
          const message =
            phase.phase === "loading"
              ? `Loading the encoder${phase.file ? `: ${phase.file.split("/").pop()}` : ""}${typeof phase.progress === "number" ? ` ${Math.round(phase.progress)}%` : ""}`
              : `Reading the texts with the encoder: ${phase.done.toLocaleString()} of ${phase.total.toLocaleString()}`;
          toast.loading(message, { id: progress });
          setEmbedding(message);
        }, undefined, nameOverride);
        toast.dismiss(progress);
        setEmbedding(null);
        if (!prepared.ok) {
          toast.error(prepared.error);
          openDock("problems");
          return;
        }
        generated = prepared.generated;
        runDataset = prepared.dataset as typeof dataset;
        if (prepared.dropped > 0) toast(`${prepared.dropped.toLocaleString()} row${prepared.dropped === 1 ? "" : "s"} with no text or no class were left out.`);
      } else {
        generated = generate(nameOverride);
      }
      if (!generated.ok) {
        toast.error(`Training code cannot be generated: ${generated.error}`);
        openDock("problems");
        return;
      }
      // A run that starts from a saved model is handed its weights; without them it would quietly start from nothing.
      let startModel: unknown = null;
      if (b.training.startFrom && runtimeTarget === "browser") {
        startModel = b.start.artifact ?? (await readSavedModel(b.training.startFrom));
        if (!startModel) {
          toast.error(`${b.start.name ?? "The saved model"} could not be read, so the run did not start. Choose another model in Training, or start from random weights.`);
          openDock("problems");
          return;
        }
      }
      if (getActiveProject()?.id !== projectId) return;
      if (generated.requirements && generated.requirementsFilename) applyFileChanges({ [generated.requirementsFilename]: generated.requirements });
      onGenerateCode?.(generated.code, generated.filename);
      openDock("run");
      // The run is bound now to the project, graph (as it is on the canvas) and dataset version it starts with;
      // it may end after the person has opened another project or model.
      const saved = persistGraph();
      const context = builderRunContext({
        modelGraphId: saved?.id ?? null,
        design: { nodes: b.graph.nodes, connections: b.graph.connections, training: { ...b.training, modelName: runModelName } },
        datasetId: dataset?.datasetId ?? null,
        datasetName: dataset?.name ?? null,
        datasetVersionId: dataset?.versionId ?? null,
        datasetVersionNumber: dataset?.versionNumber ?? null,
      });
      if (await start(generated.code, generated.filename, runDataset, { ...(startModel ? { startModel } : null), context })) {
        toast.success(b.head ? "Training the layers on the encoder's vectors, in the browser." : runtimeTarget === "remote" ? "Training sent to the attached Python kernel." : "Training started in the browser.");
      }
    },
    [b.graph, b.head, prepareHeadRun, persistGraph, b.start.artifact, b.start.name, b.training, canTrain, dataset, estimate, generate, onGenerateCode, openDock, overBudget, problems, runtimeTarget, start],
  );
  const trainNow = useCallback(() => void train(false), [train]);

  // ── Queue ─────────────────────────────────────────────────────────────────
  // While a run is going (here, or in another project) another can be asked for: it is copied now — the
  // graph as drawn, the settings, the dataset version chosen — and starts when the runner is free.
  // A head on an encoder is not queued: the queue generates plain TF.js code from the copied graph, and the encoder has to read the texts first.
  const queueable = !pinned && !empty && !hubGraph && !b.head && runtimeTarget === "browser" && !!dataset?.datasetId && !!dataset.versionId && (running || training.busyElsewhere);
  const queueTrain = useCallback(() => {
    const open = getActiveProject();
    if (!queueable || !open || !dataset?.datasetId || !dataset.versionId) return;
    const blocked = problems.some((problem) => problem.severity === "error" || problem.fails) || overBudget;
    if (blocked) {
      toast.error("Fix the problems with this model before queueing it.");
      openDock("problems");
      return;
    }
    const runModelName = modelNameForVersion(b.training.modelName, dataset.versionNumber, dataset.currentVersionNumber);
    const generated = generate(runModelName === b.training.modelName ? undefined : { modelName: runModelName });
    if (!generated.ok) {
      toast.error(`Training code cannot be generated: ${generated.error}`);
      openDock("problems");
      return;
    }
    const saved = persistGraph();
    const label = `${runModelName} on ${dataset.name}${dataset.versionNumber ? ` v${dataset.versionNumber}` : ""}`;
    enqueueTraining({
      projectId: open.id,
      label,
      modelName: runModelName,
      modelGraphId: saved?.id ?? null,
      design: structuredClone({ nodes: b.graph.nodes, connections: b.graph.connections, training: { ...b.training, modelName: runModelName } }),
      datasetId: dataset.datasetId,
      datasetName: dataset.name,
      versionId: dataset.versionId,
      versionNumber: dataset.versionNumber ?? null,
      currentVersionNumber: dataset.currentVersionNumber ?? null,
    });
    openDock("runs");
    toast.success(`Queued ${label}. It starts when the current run ends.`);
  }, [b.graph, persistGraph, b.training, dataset, generate, openDock, overBudget, problems, queueable]);

  // ── Memory ────────────────────────────────────────────────────────────────
  // When a run needs more than its budget, the check before training shows where the memory goes
  // and what would lower it. The fixes are worked out only then: each one is tried on a copy of
  // the graph, so its saving is the one this model would get.
  const { graph, applyMemoryFixes, memoryBudget } = b;
  const batchSize = b.training.batchSize;
  const memoryCheck = useMemo<MemoryCheckInfo | null>(() => {
    if (!overBudget || !b.memory) return null;
    const fixes = suggestMemoryFixes(graph, batchSize, memoryBudget.bytes);
    return {
      memory: b.memory,
      budget: memoryBudget,
      fixes,
      chosen: fixesToFit(graph, batchSize, fixes, memoryBudget.bytes),
      after: (chosen) => memoryWithFixes(graph, batchSize, chosen),
    };
  }, [b.memory, batchSize, graph, memoryBudget, overBudget]);

  // "Apply & train": the run starts from the graph the fixes leave, which is there on the next render.
  const trainWhenApplied = useRef(false);
  const applyAndTrain = useCallback(
    (fixes: MemoryFix[]) => {
      if (applyMemoryFixes(fixes)) trainWhenApplied.current = true;
      else void train(true);
    },
    [applyMemoryFixes, train],
  );
  useEffect(() => {
    if (!trainWhenApplied.current) return;
    trainWhenApplied.current = false;
    void train(true);
  }, [graph, batchSize, train]);

  // ── Keyboard ──────────────────────────────────────────────────────────────
  const { undo, redo, duplicateSelected, selectAll } = b;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // This view stays mounted while another is shown; its shortcuts are its own.
      if (!root.current || root.current.offsetParent === null) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      const key = event.key.toLowerCase();
      if (key === "k" && !event.shiftKey) {
        event.preventDefault();
        openQuickAdd();
        return;
      }
      // In a text field these keys edit the text.
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (key === "y") {
        event.preventDefault();
        redo();
      } else if (key === "d") {
        event.preventDefault();
        duplicateSelected();
      } else if (key === "a") {
        event.preventDefault();
        selectAll();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [duplicateSelected, openQuickAdd, redo, selectAll, undo]);

  // ── Clipboard ─────────────────────────────────────────────────────────────
  // Copying puts the selected layers on the clipboard as the JSON an export writes, and pasting
  // reads such JSON back — copied here, in another project, or sent by someone
  // (../canvas/useCanvasClipboard.ts). A paste lands where the pointer is over the canvas.
  const { copySelection, pasteJson, remove } = b;
  const copyAsJson = (cut: boolean): string | null => {
    const copied = copySelection();
    if (!copied) return null;
    // On a canvas that cannot be edited, a cut is still a copy.
    const removing = cut && !readOnly;
    if (removing) remove(selected);
    toast.success(`${removing ? "Cut" : "Copied"} ${plural(copied.layers, "layer")} as JSON, paste with ${MOD_KEY} V.`);
    return copied.json;
  };
  useCanvasClipboard(canvas, {
    copy: () => copyAsJson(false),
    cut: () => copyAsJson(true),
    paste: (text, at) => {
      const problem = pasteJson(text, at);
      if (problem) toast.error(`Nothing was pasted. ${problem}`);
    },
  });

  /** The inspector's copy button: the same JSON, written through the clipboard API. */
  const copyLayers = useCallback(async () => {
    const copied = copySelection();
    if (!copied) return;
    if (await writeClipboardText(copied.json)) toast.success(`Copied ${plural(copied.layers, "layer")} as JSON, paste with ${MOD_KEY} V.`);
    else toast.error(`The browser did not let the page write to the clipboard. Click the canvas and press ${MOD_KEY} C instead.`);
  }, [copySelection]);

  // ── Status ────────────────────────────────────────────────────────────────
  const errors = problems.filter((problem) => problem.severity === "error").length;
  const warnings = problems.length - errors;
  const layerCount = nodes.filter((node) => !isAnnotation(node.type)).length;
  const lastEpoch = training.run.epochs[training.run.epochs.length - 1];
  const whyReadOnly = pinned
    ? "Pinned by Research, shown here, edited there."
    : training.active
      ? "The canvas is locked while this model trains."
      : b.userLocked
        ? "The canvas is locked. Unlock it in the toolbar to edit."
        : null;

  const project = getActiveProject();

  return (
    <div ref={root} className="hub-surface relative flex h-full min-h-0 flex-1 flex-col overflow-hidden text-foreground">
      <header className="@container flex h-[50px] shrink-0 items-center gap-2 border-b border-border/70 px-4">
        <BuilderMark />
        <h1 className="mr-1 shrink-0 font-display text-[14px] font-semibold tracking-tight text-foreground">Model Builder</h1>
        <DesignMenu locked={training.active} />
        {!empty && <PortabilityBadge portability={portability} onSelectNode={showNode} />}
        <span className="flex-1" />
        {datasetControl}
        <HubButton aria-label="Training" onClick={() => setTrainingOpen(true)} disabled={pinned} title="Epochs, batch size, early stopping and checkpoints">
          <SlidersHorizontal aria-hidden className="h-3 w-3" />
          <span className="hidden @4xl:inline">Training</span>
        </HubButton>
        <HubButton onClick={() => setJsonMode("export")} title="Export or import the model as JSON" aria-label="Model JSON">
          <Braces aria-hidden className="h-3 w-3" />
          <span className="hidden @4xl:inline">JSON</span>
        </HubButton>
        <HubButton
          aria-label="Generate Code"
          disabled={pinned || empty}
          title={pinned ? "Edit this pinned model in Research Configuration or Code." : "Save the graph and record its training code as a project asset"}
          onClick={() => {
            if (b.publishCode()?.ok) openDock("code");
          }}
        >
          <Code2 aria-hidden className="h-3 w-3" />
          <span className="hidden @3xl:inline">Generate Code</span>
        </HubButton>
        {!pinned && !empty && project?.id && (
          <AddToPipelineMenu
            projectId={project.id}
            what="this model graph"
            suggestedName={suggestedPipelineName(b.training.modelName.trim() || "Model")}
            unavailable="Add some layers to the graph first."
            className="grid h-[28px] w-[30px] shrink-0 place-items-center rounded-lg border border-border bg-foreground/[0.04] text-foreground transition-colors hover:bg-foreground/[0.08] [&>svg]:h-3.5 [&>svg]:w-3.5"
            step={() => {
              // Saved as it is right now, so the pipeline trains what is on the canvas.
              const asset = b.persist();
              return asset ? stepForAsset(project.id, "modelGraph", asset.id) : null;
            }}
          />
        )}
        {hubGraph ? (
          <span
            title="A Hugging Face model is fine-tuned by a Python script, on a GPU machine or in Colab. It cannot run in the browser, so the browser runtime is not available for this graph."
            className="flex h-[28px] shrink-0 items-center gap-1.5 rounded-lg border border-border bg-foreground/[0.04] px-2.5 text-xs text-muted-foreground"
          >
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-hub-warn" />
            Browser unavailable · script
          </span>
        ) : b.head ? (
          <span
            title="The encoder reads each text once, in this browser, and the layers after it are trained on what it reads. The encoder's own weights are not changed. It runs here whatever runtime is chosen."
            className="flex h-[28px] shrink-0 items-center gap-1.5 rounded-lg border border-border bg-foreground/[0.04] px-2.5 text-xs text-muted-foreground"
          >
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-hub-success" />
            Runs in the browser · encoder frozen
          </span>
        ) : (
          runtimeControl
        )}
        {hubGraph ? (
          <HubButton variant="gradient" onClick={() => openDock("code")} title="The script that fine-tunes this model, with its requirements, rows and a notebook for Colab">
            <Code2 aria-hidden className="h-3 w-3" />
            Get the script
          </HubButton>
        ) : running ? (
          <>
            <HubButton variant="outline" disabled={!queueable} onClick={queueTrain} title="Add another run to the queue: the model as drawn now, on the dataset version chosen. It starts when this one ends.">
              <ListPlus aria-hidden className="h-3 w-3" />
              Queue
            </HubButton>
            <HubButton variant="danger" onClick={training.stop} title="Stop the run">
              <Square aria-hidden className="h-2.5 w-2.5 fill-current" />
              Stop
            </HubButton>
          </>
        ) : (
          <HubButton
            variant="gradient"
            busy={starting || !!embedding}
            disabled={!canTrain}
            onClick={trainNow}
            title={
              training.busyElsewhere
                ? `A model is still training in “${training.elsewhere}”. It is saved there when it finishes; train this one after.`
                : b.head
                ? "Read the texts with the encoder, then train the layers on what it reads, in this browser"
                : remoteUnavailable
                ? `The Jupyter kernel is ${remoteRuntimeStatus}. Wait until it is ready.`
                : pinned
                  ? "A pinned architecture is run from Research."
                  : empty
                    ? "Add layers to train a model."
                    : runtimeTarget === "remote"
                      ? "Generate the Python script and run it on the attached kernel"
                      : "Generate the TF.js script and run it in this browser"
            }
          >
            {!starting && !embedding && <Play aria-hidden className="h-3 w-3 fill-current" />}
            {embedding ? "Reading…" : "Train"}
          </HubButton>
        )}
        {!running && training.busyElsewhere && !hubGraph && (
          <HubButton variant="outline" disabled={!queueable} onClick={queueTrain} title="Add this run to the queue. It starts when the run in the other project ends.">
            <ListPlus aria-hidden className="h-3 w-3" />
            Queue
          </HubButton>
        )}
      </header>

      {pinned && (
        <div className="shrink-0 border-b border-border/70 px-4 py-2">
          <Callout
            tone="accent"
            actions={
              <>
                <HubButton size="sm" variant="outline" onClick={() => requestOpenView({ view: "research" })}>
                  Open Research
                </HubButton>
                <HubButton size="sm" variant="outline" onClick={() => requestOpenView({ view: "code" })}>
                  Open Code
                </HubButton>
              </>
            }
          >
            Pinned Research architecture · source code is authoritative. Edit the model in Research Configuration or Code.
          </Callout>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {railOpen && <LayerRail disabled={readOnly} onAdd={addFromRail} onLoadTemplate={loadTemplate} onCollapse={foldRail} onQuickAdd={openQuickAdd} />}

        <div ref={setCanvas} className="@container relative min-w-0 flex-1 bg-studio-bg/60">
          <FlowCanvas
            view={view}
            connections={connections}
            editable={!readOnly}
            gridSnap={b.gridSnap}
            showMinimap={showMinimap}
            selectionRevision={b.selectionRevision}
            onSelect={b.selectOnCanvas}
            onMove={b.moveNodes}
            onRemove={b.remove}
            onConnect={b.connect}
            onDropLayer={dropLayer}
            onInsertOn={insertOn}
            onAddAt={addAt}
          />

          {empty && <EmptyCanvas disabled={readOnly} onQuickAdd={openQuickAdd} onImport={() => setJsonMode("import")} onLoadTemplate={loadTemplate} />}

          {/* The model's name and what it adds up to, on the canvas itself. */}
          <div className="pointer-events-none absolute left-6 top-5 z-10 flex max-w-[calc(100%-3rem)] flex-col items-start gap-3">
            {!empty && (
              <div className="pointer-events-auto">
                <input
                  value={b.training.modelName}
                  onChange={(event) => b.setTraining({ modelName: event.target.value })}
                  disabled={pinned}
                  aria-label="Model name"
                  title="Names the saved model and its checkpoints"
                  spellCheck={false}
                  size={Math.max(6, b.training.modelName.length)}
                  className="-ml-1.5 max-w-full rounded-lg border border-transparent bg-transparent px-1.5 font-display text-[26px] font-semibold leading-tight tracking-tight text-foreground outline-none transition-colors hover:border-border focus:border-primary/50 focus:bg-card/70"
                />
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-[11.5px] text-muted-foreground">
                  {training.active && <span className="text-hub-success">training</span>}
                  {training.active && lastEpoch && (
                    <span>
                      · epoch {lastEpoch.epoch}
                      {lastEpoch.totalEpochs ? ` / ${lastEpoch.totalEpochs}` : ""} ·
                    </span>
                  )}
                  <span>{plural(layerCount, "layer")}</span>
                  {b.head?.parameters && (
                    <>
                      <span aria-hidden>·</span>
                      <span title="The encoder's own parameters, which are not changed">{formatCompact(b.head.parameters)} encoder params, frozen</span>
                    </>
                  )}
                  {b.hub && b.hub.parameters && (
                    <>
                      <span aria-hidden>·</span>
                      <span>
                        {formatCompact(b.hub.parameters)} params
                        {b.hub.figures?.trainable ? ` · ${b.hub.figures.trainable === null ? "" : "≈ "}${formatCompact(b.hub.figures.trainable)} trainable` : ""}
                      </span>
                    </>
                  )}
                  {estimate && estimate.totalParams > 0 && (
                    <>
                      <span aria-hidden>·</span>
                      <span>
                        {formatCompact(estimate.totalParams)} params
                        {estimate.frozenParams > 0 && ` · ${formatCompact(estimate.trainableParams)} trainable`}
                      </span>
                      <span aria-hidden>·</span>
                      <span
                        className={cn(overBudget && "text-hub-warn")}
                        title={`Estimated training memory at batch ${b.training.batchSize}: parameters (weights, gradients, optimizer state) and the activations kept for the backward pass.${overBudget ? " More than the memory budget." : ""}`}
                      >
                        ~{formatBytes(b.memory ? b.memory.totalBytes : estimate.estimatedVRAMBytes)}
                      </span>
                    </>
                  )}
                </p>
              </div>
            )}
            {!b.hub && !b.head && (
            <Suggestions
              dataset={dataset}
              cursor={cursorSource ?? null}
              nodes={nodes}
              disabled={readOnly}
              onAddInput={(shape) => addLayer("input", { config: { shape } })}
              onAddOutputs={(columns) => addLayers(columns.map((column) => ({ layer: "output", config: outputHeadConfig(dataset, column) })))}
              onAddOutput={() => addLayer("output")}
              onShowNode={showNode}
            />
            )}
          </div>

          {/* Status, bottom left. */}
          {!empty && (
            <div className="pointer-events-none absolute bottom-[98px] left-4 right-5 z-10 flex @xl:bottom-[62px] @4xl:bottom-5 @4xl:right-[30rem]">
              {/* A backing of its own: layers pass underneath it as the canvas pans. */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg bg-background/75 px-1 py-0.5 font-mono text-[11px] text-muted-foreground backdrop-blur-sm">
                <button
                  type="button"
                  onClick={() => openDock("problems")}
                  className="pointer-events-auto flex items-center gap-1.5 rounded-md px-1 py-0.5 transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
                  title="Show the problems"
                >
                  <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", errors > 0 ? "bg-hub-danger" : warnings > 0 ? "bg-hub-warn" : "bg-hub-success")} />
                  {errors > 0 ? plural(errors, "error") : warnings > 0 ? plural(warnings, "warning") : "no problems"}
                  {errors > 0 && warnings > 0 && ` · ${plural(warnings, "warning")}`}
                </button>
                <span aria-hidden>·</span>
                <span className="pr-1">{whyReadOnly ? whyReadOnly : b.savedAt ? `saved ${new Date(b.savedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : project ? "not saved yet" : "no project open"}</span>
              </div>
            </div>
          )}

          {/* With the rail folded away, the two things it offered stay within reach. */}
          {!railOpen && (
            <Floating className="absolute left-4 top-1/2 z-10 flex -translate-y-1/2 flex-col items-center gap-0.5 p-1">
              <ToolButton onClick={() => toggleRail(true)} title="Show the layer rail" aria-label="Show the layer rail" className="w-7 justify-center px-0">
                <PanelLeftOpen className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton onClick={openQuickAdd} disabled={readOnly} title={`Add a layer (${MOD_KEY} K)`} aria-label="Add a layer" className="w-7 justify-center px-0 text-foreground">
                <Plus className="h-3.5 w-3.5" />
              </ToolButton>
            </Floating>
          )}

          {/* Toolbar, bottom right. */}
          <Floating className="absolute bottom-5 right-4 z-10 flex max-w-[calc(100%-2rem)] flex-wrap items-center justify-end gap-0.5 p-1">
            <CanvasToolSwitch />
            <ToolDivider />
            <ToolButton onClick={undo} disabled={!b.canUndo || readOnly} title={`Undo (${MOD_KEY} Z)`} aria-label="Undo">
              <Undo2 className="h-3.5 w-3.5" />
            </ToolButton>
            <ToolButton onClick={redo} disabled={!b.canRedo || readOnly} title={`Redo (${MOD_KEY} Shift Z)`} aria-label="Redo">
              <Redo2 className="h-3.5 w-3.5" />
            </ToolButton>
            <ToolDivider />
            <ToolButton onClick={b.layout} disabled={readOnly || empty} title="Arrange the layers top to bottom">
              Layout
            </ToolButton>
            <ToolButton active={b.gridSnap} onClick={() => b.setGridSnap(!b.gridSnap)} title="Snap layers to the grid while dragging">
              Snap
            </ToolButton>
            <ToolButton active={b.userLocked} onClick={() => b.setUserLocked(!b.userLocked)} disabled={pinned} title={b.userLocked ? "Unlock the canvas" : "Lock the canvas against edits"}>
              {b.userLocked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
              Lock
            </ToolButton>
            <ToolButton
              active={showMinimap}
              onClick={() => {
                setShowMinimap(!showMinimap);
                writeStored(MINIMAP_KEY, !showMinimap);
              }}
              title="Show a map of the whole model"
              aria-label="Minimap"
            >
              <MapIcon className="h-3.5 w-3.5" />
            </ToolButton>
            <ToolDivider />
            <ToolButton onClick={() => void zoomOut({ duration: 120 })} title="Zoom out" aria-label="Zoom out">
              <Minus className="h-3.5 w-3.5" />
            </ToolButton>
            <ZoomReadout />
            <ToolButton onClick={() => void zoomIn({ duration: 120 })} title="Zoom in" aria-label="Zoom in">
              <Plus className="h-3.5 w-3.5" />
            </ToolButton>
            <ToolButton onClick={() => void fitView({ ...FIT_VIEW, duration: 220 })} disabled={empty} title="Fit the model in view">
              <Maximize className="h-3 w-3" />
              Fit
            </ToolButton>
          </Floating>
        </div>

        <Inspector
          nodes={nodes}
          selected={selected}
          inputShape={singleInput ? (estimate?.perLayerParams.get(singleInput.fromNode)?.outputShape ?? null) : null}
          estimate={single ? (estimate?.perLayerParams.get(single.id) ?? null) : null}
          reached={!!single && reachable.has(single.id)}
          problems={single ? problems.filter((problem) => problem.nodeId === single.id) : []}
          dataset={dataset}
          hub={b.hub}
          disabled={readOnly}
          disabledReason={whyReadOnly}
          onUpdate={updateConfig}
          onRemove={b.remove}
          onDuplicate={duplicateSelected}
          onCopy={() => void copyLayers()}
          onFreezeAbove={b.freezeAbove}
          onUnfreeze={b.unfreeze}
          frozenCount={b.frozenCount}
          onClose={() => select([])}
          onApplyFix={applyFix}
        />
      </div>

      <Dock
        state={dock}
        onChange={setDock}
        training={training}
        nodes={nodes}
        estimate={estimate}
        warmStart={b.start.plan}
        memory={b.memory}
        memoryBudget={b.memoryBudget}
        runtimeTarget={runtimeTarget}
        reachable={reachable}
        problems={problems}
        portability={portability}
        code={b.code}
        hub={b.hub}
        dataset={dataset}
        onApplyTuning={updateConfig}
        connections={connections}
        trainingSettings={b.training}
        onApplyTrainingSettings={b.setTraining}
        modelName={b.training.modelName}
        codeFilename={codeFilename}
        pinned={pinned}
        selected={selected}
        canTrain={canTrain}
        onTrain={trainNow}
        onSelectNode={showNode}
        onApplyFix={applyFix}
        canEdit={!readOnly}
      />

      <QuickAdd target={quickAdd} onClose={() => setQuickAdd(null)} onChoose={chooseLayer} onLoadTemplate={loadTemplate} />
      <TrainingDialog
        open={trainingOpen}
        onOpenChange={setTrainingOpen}
        training={b.training}
        setTraining={b.setTraining}
        dataset={dataset}
        runtimeTarget={runtimeTarget}
        classical={classical}
        models={savedModels.filter((model) => !model.encoder)}
        encoderModels={savedModels.filter((model) => model.encoder).length}
        start={b.start}
        nodes={nodes}
        onShowCode={() => {
          setTrainingOpen(false);
          openDock("code");
        }}
      />
      <JsonDialog
        mode={jsonMode}
        onModeChange={setJsonMode}
        exportJson={b.exportJson}
        fileName={`${b.training.modelName.trim().replace(/[^\w.-]+/g, "-") || "model"}.model.json`}
        canImport={!readOnly}
        onImport={b.importJson}
        onAdd={b.pasteJson}
      />
      <PreTrainDialog
        open={preTrainOpen}
        onOpenChange={setPreTrainOpen}
        nodes={nodes}
        estimate={estimate}
        memory={b.memory}
        memoryCheck={memoryCheck}
        problems={problems}
        runtimeTarget={runtimeTarget}
        noDataset={!dataset}
        canEdit={!readOnly}
        onApplyFix={applyFix}
        onShowLayer={showNode}
        onShowProblems={() => openDock("problems")}
        onTrain={() => void train(true)}
        onApplyAndTrain={applyAndTrain}
      />
      {exportOpen && (
        <ExportPortableDialog
          open
          onOpenChange={setExportOpen}
          design={
            graphId && !pinned && nodes.length > 0
              ? { id: graphId, name: b.training.modelName.trim() || "Untitled model graph", graph: { nodes, connections }, training: b.training }
              : null
          }
          designNote={pinned ? "This model is a Research architecture, written as code in Research. Export it from there." : !graphId ? "The model is saved as you draw it. Add a layer, then export." : "The canvas has no layers yet."}
          dataset={dataset && dataset.records.length > 0 && !cursorSource ? dataset : null}
          datasetNote={cursorSource ? "This dataset is read in pages from a database, so its rows are not all here. Bring it in as a table first (Data Hub)." : "Choose a dataset in the Model Builder: the exported project carries the data the model trains on."}
        />
      )}
    </div>
  );
}
