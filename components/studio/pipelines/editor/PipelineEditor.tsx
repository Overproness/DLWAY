"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Edge, Node } from "@xyflow/react";
import { ArrowLeft, Save } from "lucide-react";
import { HubButton, IconButton } from "@/components/studio/datahub/ui/hub";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { stableStringify } from "@/lib/stableStringify";
import { getOperationAdapter } from "@/lib/pipelines/adapters/registry";
import { getDefinition, getRevision, listDefinitionsByProject, saveDraft } from "@/lib/pipelines/definitions/revisionStore";
import { rememberPipelineNames } from "@/lib/pipelines/operations/pipelineNames";
import { portsOf } from "@/lib/pipelines/adapters/registry";
import { nodeFromAsset } from "@/lib/pipelines/operations/nodeFromAsset";
import { applyReplacement } from "@/lib/pipelines/assets/references";
import { normalizeParameters } from "@/lib/pipelines/parameters";
import type { PipelineParameter } from "@/lib/pipelines/types";
import { AssetDragPanel, type DraggedAssetPayload, type DraggedOperationPayload } from "./AssetDragPanel";
import { STEP_PALETTE } from "@/lib/pipelines/operations/stepPalette";
import { PipelineCanvas } from "./PipelineCanvas";
import { NodeConfigSheet } from "./NodeConfigSheet";
import { RunPanel } from "./RunPanel";
import { toFlowGraph, toLayout, toPipelineGraph, type OperationNodeData } from "./graphMapping";

const DEFAULT_NAME = "Untitled pipeline";

function newNodeId(): string {
  return `node_${crypto.randomUUID().slice(0, 8)}`;
}

/** Everything a save would write, as one comparable string — selection and measurement noise from
 *  the canvas never enters it, so "unsaved changes" means something the user actually did. */
function snapshotOf(name: string, nodes: Node<OperationNodeData>[], edges: Edge[], parameters: PipelineParameter[]): string {
  return stableStringify({
    name,
    parameters: normalizeParameters(parameters) ?? [],
    nodes: [...nodes]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((n) => ({
        id: n.id,
        operationId: n.data.operationId,
        operationVersion: n.data.operationVersion,
        config: n.data.config,
        binding: n.data.binding,
        parameterBindings: n.data.parameterBindings,
        timeoutMs: n.data.timeoutMs,
        retryPolicy: n.data.retryPolicy,
        x: Math.round(n.position.x),
        y: Math.round(n.position.y),
      })),
    edges: edges.map((e) => [e.source, e.sourceHandle ?? null, e.target, e.targetHandle ?? null]).sort(),
  });
}

interface PipelineEditorProps {
  projectId: string;
  /** Omit to start a brand-new, unsaved pipeline. */
  definitionId?: string;
  onExit: () => void;
}

/** Assembles the 3-pane editor (existing-work drag panel | canvas | run panel) and owns the
 *  in-editor graph as plain useState — {name, nodes, edges} is far smaller than PrepFlow's own
 *  graph state, so a dedicated Zustand store isn't warranted here (see the plan). The graph is
 *  saved as the definition's draft (with canvas positions); Publish & Run saves it first. */
export function PipelineEditor({ projectId, definitionId, onExit }: PipelineEditorProps) {
  const [name, setName] = useState(DEFAULT_NAME);
  const [currentDefinitionId, setCurrentDefinitionId] = useState(definitionId);
  const [nodes, setNodes] = useState<Node<OperationNodeData>[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [parameters, setParameters] = useState<PipelineParameter[]>([]);
  const [configNodeId, setConfigNodeId] = useState<string | null>(null);
  // null while an existing pipeline is still loading; a new one starts out clean and empty.
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(() => (definitionId ? null : snapshotOf(DEFAULT_NAME, [], [], [])));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [leavePromptOpen, setLeavePromptOpen] = useState(false);

  const snapshot = useMemo(() => snapshotOf(name, nodes, edges, parameters), [name, nodes, edges, parameters]);
  const loading = savedSnapshot === null;
  const dirty = !loading && snapshot !== savedSnapshot;

  // What a "Run Pipeline" step should call the pipeline it runs on the canvas.
  useEffect(() => {
    void listDefinitionsByProject(projectId).then(rememberPipelineNames);
  }, [projectId]);

  useEffect(() => {
    if (!definitionId) return;
    let cancelled = false;
    (async () => {
      const definition = await getDefinition(definitionId);
      if (cancelled) return;
      if (!definition) {
        setSavedSnapshot(snapshotOf(DEFAULT_NAME, [], [], []));
        return;
      }
      // The draft is the working copy (with the positions the user left); a pipeline that was only
      // ever published falls back to its revision, laid out afresh.
      let flow: { nodes: Node<OperationNodeData>[]; edges: Edge[] } = { nodes: [], edges: [] };
      let loadedParameters: PipelineParameter[] = [];
      if (definition.draft) {
        flow = toFlowGraph(definition.draft.nodes, definition.draft.edges, definition.draft.layout);
        loadedParameters = definition.draft.parameters ?? [];
      } else if (definition.publishedRevisionId) {
        const revision = await getRevision(definition.publishedRevisionId);
        if (cancelled) return;
        if (revision) {
          flow = toFlowGraph(revision.nodes, revision.edges);
          loadedParameters = revision.parameterSchema ?? [];
        }
      }
      setName(definition.name);
      setNodes(flow.nodes);
      setEdges(flow.edges);
      setParameters(loadedParameters);
      setSavedSnapshot(snapshotOf(definition.name, flow.nodes, flow.edges, loadedParameters));
    })();
    return () => {
      cancelled = true;
    };
  }, [definitionId]);

  const latest = useRef({ projectId, definitionId: currentDefinitionId, name, nodes, edges, parameters, dirty });
  useEffect(() => {
    latest.current = { projectId, definitionId: currentDefinitionId, name, nodes, edges, parameters, dirty };
  });
  const skipAutosaveRef = useRef(false);

  // Leaving the editor any way other than Discard (a project switch unmounts it) keeps the edits:
  // best-effort, since nothing can be awaited here.
  useEffect(
    () => () => {
      const s = latest.current;
      if (!s.dirty || skipAutosaveRef.current) return;
      const graph = toPipelineGraph(s.nodes, s.edges);
      void saveDraft({ projectId: s.projectId, definitionId: s.definitionId, name: s.name, nodes: graph.nodes, edges: graph.edges, parameters: s.parameters, layout: toLayout(s.nodes) }).catch(() => {});
    },
    [],
  );

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /** Saves the working copy and resolves to the definition's id. Failures surface in the header. */
  const save = useCallback(async (): Promise<string> => {
    setSaving(true);
    setSaveError(null);
    const savedSnapshotValue = snapshotOf(name, nodes, edges, parameters);
    try {
      const graph = toPipelineGraph(nodes, edges);
      const definition = await saveDraft({ projectId, definitionId: currentDefinitionId, name, nodes: graph.nodes, edges: graph.edges, parameters, layout: toLayout(nodes) });
      setCurrentDefinitionId(definition.id);
      setSavedSnapshot(savedSnapshotValue);
      return definition.id;
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      setSaving(false);
    }
  }, [projectId, currentDefinitionId, name, nodes, edges, parameters]);

  const handleBack = () => {
    if (dirty) setLeavePromptOpen(true);
    else onExit();
  };

  const addNode = (operationId: string, config: unknown, position: { x: number; y: number }) => {
    const adapter = getOperationAdapter(operationId);
    const newNode: Node<OperationNodeData> = {
      id: newNodeId(),
      type: "operation",
      position,
      data: { operationId, operationVersion: adapter?.operationVersion ?? 1, config },
    };
    setNodes((prev) => [...prev, newNode]);
  };

  const handleDropOperation = (payload: DraggedOperationPayload, position: { x: number; y: number }) => {
    const step = STEP_PALETTE.find((s) => s.operationId === payload.operationId);
    if (step) addNode(step.operationId, step.defaultConfig(projectId), position);
  };

  const handleDropAsset = async (payload: DraggedAssetPayload, position: { x: number; y: number }) => {
    // Null when the asset was removed between drag start and drop, or can't be used (AssetDragPanel
    // already greys those out); nothing is added then.
    const made = await nodeFromAsset(projectId, payload.type, payload.assetId);
    if (made) addNode(made.operationId, made.config, position);
  };

  const configNode = nodes.find((n) => n.id === configNodeId) ?? null;
  // The dataset feeding the open node's input, when the node upstream reads a known one.
  const upstreamEdge = configNode ? edges.find((e) => e.target === configNode.id && (e.targetHandle ?? "primary") === "data") : undefined;
  const upstreamNode = upstreamEdge ? nodes.find((n) => n.id === upstreamEdge.source) : undefined;
  const upstreamDatasetId =
    upstreamNode?.data.operationId === "dataHub.readDataset" ? ((upstreamNode.data.config as { datasetId?: string } | undefined)?.datasetId ?? undefined) : undefined;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-studio-bg">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-studio-border px-3">
        <IconButton onClick={handleBack} title="Back to Pipelines">
          <ArrowLeft className="h-3.5 w-3.5" />
        </IconButton>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-7 w-64 border-none bg-transparent text-sm font-semibold shadow-none focus-visible:ring-1"
          placeholder={DEFAULT_NAME}
          disabled={loading}
        />
        <span className={`text-[11px] ${saveError ? "text-destructive" : "text-muted-foreground"}`} data-testid="save-status">
          {saveError ? `Couldn't save: ${saveError}` : loading ? "Loading…" : saving ? "Saving…" : dirty ? "Unsaved changes" : "Saved"}
        </span>
        <div className="flex-1" />
        <HubButton variant="outline" size="sm" disabled={loading || saving || !dirty} onClick={() => void save().catch(() => {})}>
          <Save className="h-3 w-3" /> Save
        </HubButton>
      </div>

      <ResizablePanelGroup direction="horizontal" className="min-h-0 flex-1 overflow-hidden">
        <ResizablePanel id="pipelines-assets" order={1} defaultSize={18} minSize={12} maxSize={30}>
          <AssetDragPanel projectId={projectId} />
        </ResizablePanel>
        <ResizableHandle withHandle />

        <ResizablePanel id="pipelines-canvas" order={2} minSize={30}>
          <PipelineCanvas
            nodes={nodes}
            edges={edges}
            onChange={(next) => {
              setNodes(next.nodes);
              setEdges(next.edges);
            }}
            onOpenNodeConfig={setConfigNodeId}
            onDropAsset={(payload, position) => void handleDropAsset(payload, position)}
            onDropOperation={handleDropOperation}
          />
        </ResizablePanel>
        <ResizableHandle withHandle />

        <ResizablePanel id="pipelines-run" order={3} defaultSize={22} minSize={16} maxSize={36}>
          <RunPanel projectId={projectId} definitionId={currentDefinitionId} name={name} nodes={nodes} edges={edges} parameters={parameters} onParametersChange={setParameters} onReplaceAsset={(nodeId, missing, choice) => setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, config: applyReplacement({ config: n.data.config }, missing, choice).config } } : n)))} busy={loading || saving} onSaveDraft={save} />
        </ResizablePanel>
      </ResizablePanelGroup>

      <NodeConfigSheet
        node={configNode}
        connectedPorts={edges.filter((e) => e.target === configNodeId).map((e) => e.targetHandle ?? "primary")}
        upstreamDatasetId={upstreamDatasetId}
        parameters={parameters}
        definitionId={currentDefinitionId}
        onClose={() => setConfigNodeId(null)}
        onChange={(nodeId, config) => {
          setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, config } } : n)));
          // A step whose ports follow its settings (a code step's extra inputs and outputs) can lose one: its wires go with it.
          const operationId = nodes.find((n) => n.id === nodeId)?.data.operationId;
          const ports = operationId ? portsOf(operationId, config) : undefined;
          if (ports) {
            setEdges((prev) =>
              prev.filter(
                (e) =>
                  (e.target !== nodeId || ports.inputs.some((p) => p.name === (e.targetHandle ?? "primary"))) &&
                  (e.source !== nodeId || ports.outputs.some((p) => p.name === (e.sourceHandle ?? "output"))),
              ),
            );
          }
        }}
        onRetryChange={(nodeId, retryPolicy) => setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, retryPolicy } } : n)))}
        onTimeoutChange={(nodeId, timeoutMs) => setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, timeoutMs } } : n)))}
        onBindingsChange={(nodeId, parameterBindings) => setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, parameterBindings } } : n)))}
      />

      <AlertDialog open={leavePromptOpen} onOpenChange={setLeavePromptOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Save your changes?</AlertDialogTitle>
            <AlertDialogDescription>&ldquo;{name}&rdquo; has changes that aren&rsquo;t saved yet.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                skipAutosaveRef.current = true;
                onExit();
              }}
            >
              Discard
            </AlertDialogAction>
            <AlertDialogAction
              onClick={() => {
                void save()
                  .then(() => {
                    skipAutosaveRef.current = true; // just saved — the unmount hook would only repeat it
                    onExit();
                  })
                  .catch(() => {});
              }}
            >
              Save
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
