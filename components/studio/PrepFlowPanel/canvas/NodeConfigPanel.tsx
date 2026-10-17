"use client";
import { memo, useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter, SheetDescription } from "../../../ui/sheet";
import { Button } from "../../../ui/button";
import { usePrepFlowStore } from "../../../../lib/ml/preprocessing/prepFlowStore";
import { getTransform } from "../../../../lib/ml/preprocessing/registry";
import { inputNodeIdsInOrder, getDescendantIds } from "../../../../lib/ml/preprocessing/graph/graphUtils";
import { dataFrameToSchema } from "../../../../lib/ml/preprocessing/graph/schemaAtNode";
import { runStepOnMainThread } from "../../../../lib/ml/preprocessing/graph/graphRunner";
import type { DataFrame, PipelineStep, Transform } from "../../../../lib/ml/preprocessing/types";
import type { NodeResult } from "../../../../lib/ml/preprocessing/graph/types";
import { ParamsForm } from "../ParamsForm";
import { PrepFlowSchemaBridge } from "../PrepFlowSchemaBridge";
import { MiniGridPreview } from "./MiniGridPreview";
import { StepChangeSummary } from "./StepChangeSummary";
import { ColumnStatsPanel } from "../ColumnStatsPanel";
import { BESPOKE_FORMS } from "./nodeForms/registry";
import { retiredStepNote } from "../../../../lib/ml/preprocessing/retiredSteps";

interface NodeConfigPanelProps {
  nodeId: string | null;
  onClose: () => void;
}

/** Runs a transform once against resolved inputs — shared by the debounced live-preview effect
 *  and the Apply handler so the "preview before saving" and "actually saved" code paths can't
 *  drift apart. It follows the rules of a whole-graph run (a step learns from the train rows of a split table, the target column reaches the steps that read it), so the preview of a step
 *  is what the graph then produces. */
async function runOnce(transform: Transform, params: Record<string, unknown>, inputs: DataFrame[], targetColumn?: string): Promise<{ df: DataFrame; log: string[] }> {
  if (transform.multiInput && inputs.length < 2) throw new Error("Connect all required input ports first.");
  if (!transform.multiInput && !inputs[0]) throw new Error("Connect this node's input first.");
  const run = await runStepOnMainThread(transform, { ...params, _targetColumn: targetColumn }, inputs);
  if (!run) throw new Error("Connect all required input ports first.");
  if (run.assertionPassed === false) throw new Error(run.log.join("; ") || "Assertion failed");
  return { df: run.df, log: run.log };
}

/**
 * Generic node config panel shell (PLAN §4.1 / §7 phase 2): title + auto-summary, live sampled
 * preview, Apply/Cancel, dynamic schema-aware ParamsForm. This is the config panel for every
 * node type that doesn't have a bespoke form yet (§7 phase 3 layers richer UX for the 5
 * highest-usage types on top — see nodeForms/ — but every type is fully configurable from here
 * on day one, nothing is hardcoded or unreachable).
 */
export const NodeConfigPanel = memo(function NodeConfigPanel({ nodeId, onClose }: NodeConfigPanelProps) {
  // Narrowed selectors: `graph.nodes.map(...)`/`updateNodeData` in the store always rebuild the
  // node array with a fresh top-level reference, but preserve the object reference of every node
  // OTHER than the one being patched. Selecting the specific node (and edges, which only change on
  // structural connect/disconnect, not on data/status updates) means this panel doesn't re-render
  // on every node status change elsewhere in the graph during a Run — only subscribing to the
  // whole `graph` object would.
  const node = usePrepFlowStore((s) => s.graph?.nodes.find((n) => n.id === nodeId));
  const edges = usePrepFlowStore((s) => s.graph?.edges);
  const updateNodeData = usePrepFlowStore((s) => s.updateNodeData);
  const setNodeResult = usePrepFlowStore((s) => s.setNodeResult);
  const setInputSchema = usePrepFlowStore((s) => s.setInputSchema);
  const setInputSchemaRight = usePrepFlowStore((s) => s.setInputSchemaRight);
  const targetColumn = usePrepFlowStore((s) => s.graph?.targetColumns?.[0]);

  const stepData = node?.data.kind === "step" ? node.data : undefined;
  const transform = stepData ? getTransform(stepData.transformId) : undefined;

  const [draftParams, setDraftParams] = useState<Record<string, unknown>>({});
  const [previewDf, setPreviewDf] = useState<DataFrame | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Resets local draft state when the panel switches to a different node — an intentional
    // "sync from external store on key change" effect, not a derivable-during-render value.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (stepData) setDraftParams(stepData.params);
    setPreviewDf(null);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId]); // only reset the draft when switching to a different node, not on every keystroke

  const inputIds = useMemo(() => (node && edges ? inputNodeIdsInOrder(edges, node.id) : []), [node, edges]);
  // Narrowed to just this node's own inputs — a bare `s.nodeResults` subscription would re-render
  // this panel every time ANY node anywhere in the graph finishes executing, not just upstream of
  // this one. useShallow bails out when none of the specific ids' entries changed identity.
  const inputResultsMap = usePrepFlowStore(
    useShallow((s) => {
      const map: Record<string, NodeResult | undefined> = {};
      for (const id of inputIds) map[id] = s.nodeResults[id];
      return map;
    }),
  );
  const inputResults = inputIds.map((id) => inputResultsMap[id]);
  const inputDfs = inputResults
    .filter((r): r is Extract<NodeResult, { status: "ok" }> => r?.status === "ok")
    .map((r) => r.df);
  const inputsReady = inputIds.length > 0 && inputDfs.length === inputIds.length;

  // Live upstream schema for every column dropdown in ParamsForm and its field components —
  // they all read usePrepFlowStore(s => s.inputSchema), so this is what makes them schema-aware
  // per-node instead of hardcoded/global. Uses the first connected input; for multiInput node
  // types (join/union) the second connected input's schema is exposed separately via
  // inputSchemaRight, which KeyPairsField reads for its "right column" dropdown.
  useEffect(() => {
    if (!stepData) { setInputSchema(null); setInputSchemaRight(null); return; }
    setInputSchema(inputDfs.length > 0 ? dataFrameToSchema(inputDfs[0], inputIds[0] ?? "unknown", "upstream") : null);
    setInputSchemaRight(inputDfs.length > 1 ? dataFrameToSchema(inputDfs[1], inputIds[1] ?? "unknown", "upstream-right") : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId, inputDfs.map((d) => d.rowCount).join(",")]);

  // Debounced live preview as the user edits params (PLAN §4.1) — separate from the node's
  // committed nodeResult; only Apply writes that.
  useEffect(() => {
    if (!transform || !inputsReady) return;
    if (transform.validateParams?.(draftParams as never)) return;
    const timeout = setTimeout(() => {
      runOnce(transform, draftParams, inputDfs, targetColumn)
        .then(({ df }) => { setPreviewDf(df); setError(null); })
        .catch((err) => setError(err instanceof Error ? err.message : String(err)));
    }, 400);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftParams, transform, inputsReady, targetColumn]);

  if (!node || !stepData || !transform) {
    return (
      <Sheet open={!!nodeId} onOpenChange={(open) => { if (!open) onClose(); }}>
        <SheetContent className="w-[480px] sm:max-w-[480px]" />
      </Sheet>
    );
  }

  const paramSummary = Object.entries(draftParams)
    .filter(([, v]) => v != null && v !== "" && (!Array.isArray(v) || v.length > 0))
    .slice(0, 2)
    .map(([k, v]) => `${k}=${Array.isArray(v) ? `${v.length} item(s)` : String(v)}`)
    .join(", ");

  const handleApply = async () => {
    const paramError = transform.validateParams?.(draftParams as never);
    if (paramError) { setError(paramError); return; }

    updateNodeData(node.id, { params: draftParams, status: "configured", errorMessage: undefined });
    // Committing new params invalidates every downstream node's cached result. This only runs on
    // Apply click, so an imperative getState() read (rather than a reactive subscription) is fine
    // here and avoids re-rendering the panel on every unrelated graph change.
    if (edges) {
      const descendantIds = getDescendantIds(edges, node.id);
      const latestNodes = usePrepFlowStore.getState().graph?.nodes ?? [];
      for (const id of descendantIds) {
        const n = latestNodes.find((nn) => nn.id === id);
        if (n?.data.kind === "step") updateNodeData(id, { status: "not_configured" });
      }
    }

    if (!inputsReady) { onClose(); return; }
    try {
      const { df, log } = await runOnce(transform, draftParams, inputDfs, targetColumn);
      setNodeResult(node.id, { status: "ok", df, log });
      updateNodeData(node.id, { status: "executed" });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setNodeResult(node.id, { status: "error", error: message });
      updateNodeData(node.id, { status: "error", errorMessage: message });
    }
    onClose();
  };

  const shimStep: PipelineStep = { id: node.id, transformId: stepData.transformId, params: draftParams, enabled: stepData.enabled };
  const BespokeForm = BESPOKE_FORMS[stepData.transformId];

  return (
    <Sheet open={!!nodeId} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent className="flex w-[480px] flex-col overflow-hidden sm:max-w-[480px]">
        <SheetHeader>
          <SheetTitle>{stepData.label ?? transform.name}{paramSummary ? `: ${paramSummary}` : ""}</SheetTitle>
          <SheetDescription>{transform.description}</SheetDescription>
        </SheetHeader>

        {retiredStepNote(stepData.transformId) && (
          <p role="note" className="rounded border border-primary/40 bg-primary/[0.07] px-2 py-1.5 text-xs">
            {retiredStepNote(stepData.transformId)}
          </p>
        )}

        {!inputsReady && (
          <p className="rounded border border-warning/40 bg-warning/10 px-2 py-1.5 text-xs text-warning">
            Connect this node&apos;s input port{transform.multiInput ? "s" : ""} on the canvas before configuring it.
          </p>
        )}

        <div className="min-h-0 flex-1 space-y-3 overflow-auto pr-1">
          {/* The numbers behind the choices below (the mean a fill would use, the spread an outlier rule cuts at) without leaving the step. */}
          {inputsReady && !transform.multiInput && inputDfs[0] && <ColumnStatsPanel df={inputDfs[0]} />}
          <PrepFlowSchemaBridge>
            {BespokeForm ? (
              <BespokeForm draftParams={draftParams} onChange={setDraftParams} inputDfs={inputDfs} previewDf={previewDf} />
            ) : (
              <ParamsForm
                step={shimStep}
                transform={transform}
                onParamsChange={setDraftParams}
              />
            )}
          </PrepFlowSchemaBridge>

          {error && <p className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">{error}</p>}

          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">Live preview</p>
            <StepChangeSummary before={inputDfs[0]} after={previewDf} />
            <div className="h-2" />
            <MiniGridPreview df={previewDf} />
          </div>
        </div>

        <SheetFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleApply}>Apply</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
});
