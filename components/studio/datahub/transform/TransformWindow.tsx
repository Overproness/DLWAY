"use client";

// Transform window — design artboard 11a ("Power-Query pattern: ribbon · live grid · replayable
// steps · two-way code drawer"). A full-bleed DataHub screen: top bar with the preview-size toggle
// and "Apply & save → vN", the ribbon with ✨ Suggest cleanup, a left rail (queries, parameters,
// quality assertions, reuse), the live grid with the step editor and code drawer, and the applied
// steps on the right.
//
// Real behavior:
//  - Apply runs applyRecipe() on the full dataset and creates a real DatasetVersion. If the recipe
//    doesn't fully fold to SQL and no full-data loader exists it refuses instead of saving the sample.
//  - "full" preview counts rows first and only loads the whole table when it fits in the browser.
//  - Suggest cleanup profiles the source and proposes qualityIssues.ts's fixes (quickFix.ts steps).
//  - Quality assertions are the dataset's saved schema-editor constraints, checked live against the
//    transformed preview.
//  - Parameters: named values step settings bind to as {{name}}; resolved before preview, SQL
//    folding and Apply. Defaults travel with the template, this run's values land on the version.
//  - Save as template stores the recipe as a transformRecipe asset; "Start from template" loads one
//    back with its parameters. Copy exports the resolved pandas / SQL.
// Not built (omitted): scheduling ("on upstream change") and the ML ribbon group with fit-on-train
// — those live in PrepFlow, not DataHub.

import { useCallback, useEffect, useMemo, useState } from "react";
import { PipelineRunner } from "@/lib/ml/preprocessing/pipeline";
import { defaultParams } from "@/lib/ml/preprocessing/registry";
import type { DataFrame, PreprocessingPipeline } from "@/lib/ml/preprocessing/types";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import type { DatasetVersion } from "@/lib/dataHub/model/types";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { useTransformSession, getSecondaryDatasetId } from "@/lib/dataHub/transform/useTransformSession";
import { pipelineFromSpecs, type StepSpec } from "@/lib/dataHub/transform/session";
import { applyRecipe } from "@/lib/dataHub/transform/apply";
import { loadDatasetSource } from "@/lib/dataHub/transform/loadDatasetSource";
import { listRecipesForProject, saveTransformRecipe, type TransformRecipeRecord } from "@/lib/dataHub/transform/recipeStore";
import { extractReferences } from "@/lib/dataHub/transform/parameters";
import { profileDataset } from "@/lib/dataHub/profile";
import { detectQualityIssues, type QualityIssue } from "@/lib/dataHub/profile/qualityIssues";
import { seedStepsForIssue } from "@/lib/dataHub/profile/quickFix";
import { checkConstraintsJs, describeConstraint } from "@/lib/dataHub/schema/constraints";
import type { DataHubCell } from "@/lib/dataHub/types";
import { dataFrameSource } from "@/components/studio/grid/adapters/dataFrameSource";
import { DataGrid } from "@/components/studio/grid/DataGrid";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Callout, FieldLabel, HubButton, HubScreen, HubTopBar, Panel, SectionLabel, Segmented, Spacer } from "../ui/hub";
import { formatCompact } from "../ui/format";
import { ADD_TRANSFORM_STEP_EVENT } from "../DataHubCommandPalette";
import { TransformRibbon } from "./TransformRibbon";
import { AppliedStepsList } from "./AppliedStepsList";
import { StepInspector } from "./StepInspector";
import { CodeDrawer } from "./CodeDrawer";
import { ParametersPanel } from "./ParametersPanel";

const FULL_PREVIEW_MAX_ROWS = 200_000;

export interface TransformWindowProps {
  recipeId: string;
  projectId: string;
  datasetId: string;
  baseVersionId: string;
  /** A LIMIT-10000 sample already materialized as a DataFrame. */
  baseSampleDf: DataFrame;
  /** FROM-clause reference for the full source — used for folding and as Apply's real source. */
  baseTableSql: string;
  engine: EngineHandle;
  /** Materializes the full dataset for Apply's JS fallback (and the "full" preview). */
  loadFullDataFrame?: () => Promise<DataFrame>;
  /** Steps to pre-populate the session with ("Fix in Transform"). Read once at mount. */
  initialSteps?: StepSpec[];
  onClose: () => void;
  onApplied?: (version: DatasetVersion) => void;
}

type ApplyState = { status: "idle" } | { status: "applying" } | { status: "done" } | { status: "error"; message: string };
type FullPreviewState = { status: "idle" } | { status: "loading" } | { status: "ready"; df: DataFrame } | { status: "error"; message: string };
type Suggestion = { key: string; label: string; steps: StepSpec[] };

function issueLabel(issue: QualityIssue): string {
  switch (issue.kind) {
    case "outliers":
      return `Filter ${issue.count.toLocaleString()} outlier${issue.count === 1 ? "" : "s"} in ${issue.column}`;
    case "outliers-iqr":
      return `Remove ${issue.count.toLocaleString()} IQR outlier${issue.count === 1 ? "" : "s"} in ${issue.column}`;
    case "constant-column":
      return `Drop constant column ${issue.column}`;
    case "mixed-type":
      return `Cast ${issue.column} to a number (${issue.count.toLocaleString()} non-numeric)`;
    case "duplicate-rows":
      return `Remove ${issue.count.toLocaleString()} duplicate row${issue.count === 1 ? "" : "s"}`;
  }
}

function dataFrameRows(df: DataFrame): DataHubCell[][] {
  const rows: DataHubCell[][] = [];
  for (let i = 0; i < df.rowCount; i++) rows.push(df.columns.map((c) => c.values[i] as DataHubCell));
  return rows;
}

export function TransformWindow({
  recipeId,
  projectId,
  datasetId,
  baseVersionId,
  baseSampleDf,
  baseTableSql,
  engine,
  loadFullDataFrame,
  initialSteps,
  onClose,
  onApplied,
}: TransformWindowProps) {
  const dataset = useDatasetStore((s) => s.datasets[datasetId]);
  const baseVersion = useDatasetStore((s) => s.versions[baseVersionId]);

  const initialPipeline = useMemo(() => (initialSteps && initialSteps.length > 0 ? pipelineFromSpecs(initialSteps) : undefined), [initialSteps]);
  const resolveDatasetIdByName = useCallback((name: string): string | null => {
    const match = Object.values(useDatasetStore.getState().datasets).find((d) => d.name.toLowerCase() === name.toLowerCase());
    return match?.id ?? null;
  }, []);

  const [previewMode, setPreviewModeLocal] = useState<"sample" | "full">("sample");
  const [fullPreview, setFullPreview] = useState<FullPreviewState>({ status: "idle" });
  const previewBaseDf = previewMode === "full" && fullPreview.status === "ready" ? fullPreview.df : baseSampleDf;

  const {
    session,
    previewDf,
    previewError,
    isPreviewLoading,
    previewFailedStepId,
    previewFailedError,
    folding,
    pandas,
    resolvedPipeline,
    parameterValues,
    parameterIssues,
    setParameters,
    setParameterValue,
    loadTemplate,
    addStep,
    addSteps,
    replaceSteps,
    removeStep,
    moveStep,
    toggleStepEnabled,
    updateStepParams,
    setPreviewAtStep,
    setPreviewMode,
  } = useTransformSession({ recipeId, datasetId, baseVersionId, pipeline: initialPipeline }, previewBaseDf, baseTableSql, projectId, engine);

  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [applyState, setApplyState] = useState<ApplyState>({ status: "idle" });
  const [templateState, setTemplateState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [templateName, setTemplateName] = useState("");
  const [templates, setTemplates] = useState<TransformRecipeRecord[] | null>(null);
  const [copied, setCopied] = useState<"py" | "sql" | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);

  // Steps picked from the ⌘K palette while this window is open.
  useEffect(() => {
    const onAdd = (e: Event) => {
      const transformId = (e as CustomEvent<{ transformId?: string }>).detail?.transformId;
      if (transformId) setSelectedStepId(addStep(transformId, defaultParams(transformId)));
    };
    window.addEventListener(ADD_TRANSFORM_STEP_EVENT, onAdd);
    return () => window.removeEventListener(ADD_TRANSFORM_STEP_EVENT, onAdd);
  }, [addStep]);

  const fullyFoldsToSql = folding.sql !== null && folding.blockedAtStepId === null;

  const switchPreviewMode = async (mode: "sample" | "full") => {
    if (mode === "sample") {
      setPreviewModeLocal("sample");
      setPreviewMode("sample");
      return;
    }
    if (fullPreview.status === "ready") {
      setPreviewModeLocal("full");
      setPreviewMode("full");
      return;
    }
    if (!loadFullDataFrame) {
      setFullPreview({ status: "error", message: "A full preview isn't available for this source." });
      return;
    }
    setFullPreview({ status: "loading" });
    try {
      const countResult = await engine.query(`SELECT COUNT(*) FROM ${baseTableSql}`);
      const total = Number(countResult.rows[0]?.[0] ?? 0);
      if (total > FULL_PREVIEW_MAX_ROWS) {
        setFullPreview({ status: "error", message: `${total.toLocaleString()} rows is too many to preview in the browser. The sample stays on. Apply still runs on every row.` });
        return;
      }
      setFullPreview({ status: "ready", df: await loadFullDataFrame() });
      setPreviewModeLocal("full");
      setPreviewMode("full");
    } catch (err) {
      setFullPreview({ status: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleApply = async () => {
    if (parameterIssues.length > 0) {
      setApplyState({ status: "error", message: `${parameterIssues[0].message} Set it in Parameters on the left, then apply again.` });
      return;
    }
    if (!fullyFoldsToSql && !loadFullDataFrame) {
      setApplyState({
        status: "error",
        message:
          folding.blockedAtStepId !== null
            ? `A step can't run in SQL yet (blocked at "${folding.blockedAtStepId}") and there's no full-data loader, applying would only transform the ${session.sampleRows.toLocaleString()}-row sample.`
            : "This recipe has no steps yet, add at least one from the ribbon.",
      });
      return;
    }
    setApplyState({ status: "applying" });
    try {
      const loadSecondaryDataFrames: Record<string, () => Promise<DataFrame>> = {};
      for (const step of session.pipeline.steps) {
        if (!step.enabled) continue;
        const secondaryId = getSecondaryDatasetId(step);
        if (!secondaryId) continue;
        loadSecondaryDataFrames[step.id] = async () => {
          const source = await loadDatasetSource(projectId, secondaryId, engine, session.sampleRows);
          if (!source) throw new Error(`Couldn't load the secondary dataset for "${step.label ?? step.transformId}".`);
          return source.loadFull();
        };
      }
      const result = await applyRecipe({
        projectId,
        datasetId,
        pipeline: session.pipeline,
        parameterValues: session.parameterValues,
        engine,
        baseTableSql,
        loadBaseDataFrame: loadFullDataFrame ?? (async () => baseSampleDf),
        loadSecondaryDataFrames,
      });
      if (!result.ok) {
        setApplyState({
          status: "error",
          message:
            result.reason === "too-many-rows-for-js-fallback"
              ? `Too large to run without folding (${result.rowCount.toLocaleString()} rows, limit ${result.maxRows.toLocaleString()}), reorder or simplify so more steps fold to SQL.`
              : result.message,
        });
        return;
      }
      setApplyState({ status: "done" });
      onApplied?.(result.version);
    } catch (err) {
      setApplyState({ status: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  const runSuggestions = async () => {
    setSuggesting(true);
    setSuggestError(null);
    try {
      const probe = await engine.query(`SELECT * FROM ${baseTableSql} LIMIT 0`);
      const source = { kind: "duckdb" as const, engine, tableSql: baseTableSql, columns: probe.columns };
      const profiles = await profileDataset(source);
      const issues = await detectQualityIssues(source, profiles);
      setSuggestions(
        issues
          .map((issue, i) => ({
            key: `${issue.kind}-${"column" in issue ? issue.column : i}`,
            label: issueLabel(issue),
            steps: seedStepsForIssue(issue, "column" in issue ? profiles.find((p) => p.header === issue.column) : undefined),
          }))
          .filter((s) => s.steps.length > 0),
      );
    } catch (err) {
      setSuggestError(err instanceof Error ? err.message : String(err));
    } finally {
      setSuggesting(false);
    }
  };

  const saveTemplate = async () => {
    setTemplateState("saving");
    try {
      const name = templateName.trim() || (session.pipeline.name !== "Untitled recipe" ? session.pipeline.name : `${datasetName} cleanup`);
      await saveTransformRecipe({ projectId, datasetId, baseVersionId, pipeline: { ...session.pipeline, name, fittedStates: {} } });
      setTemplateState("saved");
      setTemplates(null);
    } catch {
      setTemplateState("error");
    }
  };

  const openTemplates = async () => {
    const all = await listRecipesForProject(projectId).catch(() => [] as TransformRecipeRecord[]);
    // The same template applied many times is stored once per version; list each distinct one once.
    const seen = new Set<string>();
    const distinct = all
      .sort((a, b) => b.createdAt - a.createdAt)
      .filter((r) => r.pipeline.steps.length > 0 && !seen.has(r.hash) && seen.add(r.hash));
    setTemplates(distinct);
  };

  const copyCode = (kind: "py" | "sql") => {
    const text = kind === "py" ? pandas.code : folding.sql;
    if (!text) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(kind);
      setTimeout(() => setCopied(null), 1500);
    });
  };

  // Columns available to configure the selected step = the data going INTO it, not its output.
  const selectedStepIndex = session.pipeline.steps.findIndex((s) => s.id === selectedStepId);
  const [asyncStepInputDf, setAsyncStepInputDf] = useState<DataFrame | null>(null);
  useEffect(() => {
    if (selectedStepIndex <= 0) return;
    let cancelled = false;
    const prefixPipeline: PreprocessingPipeline = { ...resolvedPipeline, steps: resolvedPipeline.steps.slice(0, selectedStepIndex) };
    PipelineRunner.fitTransform(prefixPipeline, previewBaseDf)
      .then((result) => !cancelled && setAsyncStepInputDf(result.df))
      .catch(() => !cancelled && setAsyncStepInputDf(null));
    return () => {
      cancelled = true;
    };
  }, [selectedStepIndex, resolvedPipeline, previewBaseDf]);
  const stepInputDf = selectedStepIndex > 0 ? (asyncStepInputDf ?? previewBaseDf) : previewBaseDf;

  // A fresh source id per distinct preview DataFrame — dataFrameSource caches by id.
  const activeDf = previewDf ?? previewBaseDf;
  const [gridTracked, setGridTracked] = useState({ id: 0, df: activeDf });
  let gridId = gridTracked.id;
  if (gridTracked.df !== activeDf) {
    gridId = gridTracked.id + 1;
    setGridTracked({ id: gridId, df: activeDf });
  }
  const gridSource = useMemo(() => dataFrameSource(`transform-preview-${gridId}`, activeDf), [gridId, activeDf]);

  const constraints = useMemo(() => dataset?.constraints?.list ?? [], [dataset]);
  const assertionResults = useMemo(() => {
    if (constraints.length === 0) return [];
    const headers = activeDf.columns.map((c) => c.name);
    return checkConstraintsJs(headers, dataFrameRows(activeDf), constraints);
  }, [constraints, activeDf]);

  const secondaryDatasetIds = [...new Set(session.pipeline.steps.map((s) => getSecondaryDatasetId(s)).filter((id): id is string => !!id))];
  const selectedStep = session.pipeline.steps.find((s) => s.id === selectedStepId) ?? null;
  const nextVersionNumber = (dataset?.versionCount ?? baseVersion?.versionNumber ?? 0) + 1;
  const datasetName = dataset?.name ?? datasetId;
  const rowsShown = activeDf.rowCount;
  const parameterUsage = useMemo(() => {
    const byStepId = new Map(session.pipeline.steps.map((s, i) => [s.id, s.label ?? `step ${i + 1} (${s.transformId})`]));
    return Object.fromEntries(Object.entries(extractReferences(session.pipeline)).map(([name, ids]) => [name, ids.map((id) => byStepId.get(id) ?? id)]));
  }, [session.pipeline]);
  const selectedStepIssues = selectedStep ? parameterIssues.filter((i) => i.stepId === selectedStep.id).map((i) => i.message) : [];

  return (
    <HubScreen>
      <HubTopBar
        crumbs={[
          { label: "DataHub", onClick: onClose },
          { label: "Transform", strong: true },
          {
            label: (
              <span className="font-mono text-xs text-primary">
                {datasetName} · v{nextVersionNumber} <span className="text-muted-foreground">draft</span>
              </span>
            ),
          },
        ]}
        onClose={onClose}
        closeTitle="Close without applying"
      >
        <Spacer />
        <span className="text-[11.5px] text-muted-foreground">{isPreviewLoading ? "previewing…" : "preview:"}</span>
        <Segmented
          size="sm"
          value={previewMode}
          onChange={(mode) => void switchPreviewMode(mode)}
          options={[
            { value: "sample", label: `${formatCompact(baseSampleDf.rowCount)} sample` },
            { value: "full", label: fullPreview.status === "loading" ? "loading…" : "full", disabled: fullPreview.status === "loading" },
          ]}
        />
        <HubButton variant="gradient" busy={applyState.status === "applying"} disabled={applyState.status === "applying" || session.pipeline.steps.length === 0} onClick={() => void handleApply()}>
          Apply &amp; save → v{nextVersionNumber}
        </HubButton>
      </HubTopBar>

      {(applyState.status === "done" || applyState.status === "error" || fullPreview.status === "error") && (
        <div className="flex shrink-0 flex-col gap-1.5 border-b border-border/70 px-4 py-2">
          {applyState.status === "done" && <Callout tone="success">Saved a new dataset version.</Callout>}
          {applyState.status === "error" && (
            <Callout
              tone="danger"
              actions={
                <HubButton variant="text" size="xs" className="text-muted-foreground" onClick={() => setApplyState({ status: "idle" })}>
                  dismiss
                </HubButton>
              }
            >
              {applyState.message}
            </Callout>
          )}
          {fullPreview.status === "error" && (
            <Callout
              tone="warn"
              actions={
                <HubButton variant="text" size="xs" className="text-muted-foreground" onClick={() => setFullPreview({ status: "idle" })}>
                  dismiss
                </HubButton>
              }
            >
              {fullPreview.message}
            </Callout>
          )}
        </div>
      )}

      <TransformRibbon
        onAddStep={(transformId, params) => setSelectedStepId(addStep(transformId, params))}
        right={
          <Popover onOpenChange={(open) => open && suggestions === null && !suggesting && void runSuggestions()}>
            <PopoverTrigger asChild>
              <button type="button" className="flex shrink-0 items-center gap-1.5 rounded-full border border-primary/40 bg-primary/[0.08] px-3 py-[3px] text-[11.5px] font-semibold text-primary hover:bg-primary/15">
               Suggest cleanup
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="flex w-80 flex-col gap-1 p-2">
              <span className="px-1.5 pb-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">From a profile of {datasetName}</span>
              {suggesting && <span className="px-1.5 py-2 text-xs text-muted-foreground">Profiling the full table…</span>}
              {suggestError && <span className="px-1.5 py-2 text-xs text-hub-danger">{suggestError}</span>}
              {suggestions?.length === 0 && <span className="px-1.5 py-2 text-xs text-hub-success">✓ No quality issues found.</span>}
              {suggestions?.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => {
                    addSteps(s.steps);
                    setSuggestions((prev) => prev?.filter((x) => x.key !== s.key) ?? null);
                  }}
                  className="rounded-md px-2 py-1.5 text-left text-xs hover:bg-primary/10"
                >
                  ＋ {s.label}
                </button>
              ))}
              {suggestions && suggestions.length > 0 && (
                <button type="button" onClick={() => void runSuggestions()} className="px-2 pt-1 text-left text-[11px] text-muted-foreground hover:text-foreground">
                  re-check
                </button>
              )}
            </PopoverContent>
          </Popover>
        }
      />

      <div className="flex min-h-0 flex-1 items-stretch">
        {/* ── Left rail ── */}
        <aside className="flex w-[230px] shrink-0 flex-col gap-[7px] overflow-y-auto border-r border-border/70 p-3">
          <SectionLabel>Queries</SectionLabel>
          <div className="flex flex-col gap-0.5 text-[12.5px]">
            <span className="truncate rounded-[7px] bg-primary/[0.12] px-2.5 py-[5px] font-semibold text-primary" title={datasetName}>
              {datasetName}
            </span>
            {secondaryDatasetIds.map((id) => (
              <span key={id} className="truncate rounded-[7px] px-2.5 py-[5px] text-muted-foreground" title="Joined / appended in this recipe">
                {useDatasetStore.getState().datasets[id]?.name ?? id}
              </span>
            ))}
          </div>

          <SectionLabel className="mt-1.5" right={parameterIssues.length > 0 ? <span className="text-hub-danger">{parameterIssues.length} to fix</span> : undefined}>
            Parameters
          </SectionLabel>
          <ParametersPanel
            parameters={session.pipeline.parameters ?? []}
            values={parameterValues}
            sessionValues={session.parameterValues}
            usage={parameterUsage}
            columns={baseSampleDf.columns.map((c) => c.name)}
            onChange={setParameters}
            onValueChange={setParameterValue}
          />

          <SectionLabel className="mt-1.5" right={constraints.length > 0 ? "on preview" : undefined}>
            Quality assertions
          </SectionLabel>
          {constraints.length === 0 ? (
            <span className="text-[11px] leading-normal text-muted-foreground">No constraints, add them in the schema editor and they&apos;re checked here as you transform.</span>
          ) : (
            <div className="flex flex-col gap-1 font-mono text-[11px]">
              {assertionResults.map(({ constraint, count }) => (
                <span
                  key={constraint.id}
                  className={cn("flex items-center justify-between gap-2 rounded-lg border px-2.5 py-[5px]", count > 0 ? "border-hub-warn/40 bg-hub-warn/[0.05]" : "border-border")}
                  title={count > 0 ? `${count.toLocaleString()} rows in the preview violate this` : "Holds on the preview"}
                >
                  <span className="truncate text-foreground/70">{describeConstraint(constraint)}</span>
                  <span className={count > 0 ? "text-hub-warn" : "text-hub-success"}>{count > 0 ? `${formatCompact(count)} ✕` : "✓"}</span>
                </span>
              ))}
            </div>
          )}

          <Panel className="mt-auto flex flex-col gap-[5px] bg-foreground/[0.03] px-[11px] py-2.5">
            <FieldLabel>reuse</FieldLabel>
            <input
              id="transform-template-name"
              aria-label="Template name"
              className="w-full min-w-0 rounded-md border border-border bg-background px-1.5 py-[3px] text-[11.5px] outline-none placeholder:text-muted-foreground/60 focus:border-primary/60"
              placeholder={session.pipeline.name !== "Untitled recipe" ? session.pipeline.name : `${datasetName} cleanup`}
              value={templateName}
              onChange={(e) => {
                setTemplateName(e.target.value);
                if (templateState !== "saving") setTemplateState("idle");
              }}
            />
            <button type="button" disabled={templateState === "saving" || session.pipeline.steps.length === 0} onClick={() => void saveTemplate()} className="text-left text-[11.5px] text-primary hover:underline disabled:opacity-50">
              {templateState === "saved" ? "Saved as template ✓" : templateState === "saving" ? "Saving…" : templateState === "error" ? "Save failed, retry" : "Save as template"}
            </button>
            <Popover onOpenChange={(open) => open && void openTemplates()}>
              <PopoverTrigger asChild>
                <button type="button" className="text-left text-[11.5px] text-primary hover:underline">
                  Start from template…
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" side="right" className="flex w-72 flex-col gap-1 p-2">
                <span className="px-1.5 pb-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Templates in this project</span>
                {templates === null && <span className="px-1.5 py-2 text-xs text-muted-foreground">Loading…</span>}
                {templates?.length === 0 && <span className="px-1.5 py-2 text-xs text-muted-foreground">No templates yet. Build a recipe and choose Save as template.</span>}
                {templates && templates.length > 0 && session.pipeline.steps.length > 0 && (
                  <span className="px-1.5 pb-1 text-[11px] text-hub-warn">Picking one replaces the {session.pipeline.steps.length} current step{session.pipeline.steps.length === 1 ? "" : "s"}.</span>
                )}
                {templates?.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      loadTemplate(t.pipeline);
                      setSelectedStepId(null);
                      setTemplateName(t.pipeline.name);
                    }}
                    className="flex flex-col rounded-md px-2 py-1.5 text-left hover:bg-primary/10"
                  >
                    <span className="truncate text-xs font-semibold">{t.pipeline.name}</span>
                    <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                      {t.pipeline.steps.length} step{t.pipeline.steps.length === 1 ? "" : "s"}
                      {t.pipeline.parameters?.length ? ` · ${t.pipeline.parameters.map((p) => p.name).join(", ")}` : ""} · from {useDatasetStore.getState().datasets[t.datasetId]?.name ?? "a deleted dataset"}
                    </span>
                  </button>
                ))}
              </PopoverContent>
            </Popover>
            <span className="text-[11.5px] text-muted-foreground">
              Copy:{" "}
              <button type="button" disabled={!pandas.code} onClick={() => copyCode("py")} className="text-foreground/85 hover:text-primary disabled:opacity-40">
                {copied === "py" ? "copied ✓" : ".py"}
              </button>{" "}
              ·{" "}
              <button type="button" disabled={!folding.sql} onClick={() => copyCode("sql")} className="text-foreground/85 hover:text-primary disabled:opacity-40">
                {copied === "sql" ? "copied ✓" : "SQL"}
              </button>
            </span>
          </Panel>
        </aside>

        {/* ── Grid, step editor, code ── */}
        <div className="flex min-w-0 flex-1 flex-col border-r border-border/70">
          {previewError && (
            <div className="shrink-0 px-3.5 pt-2.5">
              <Callout tone="danger">{previewError}</Callout>
            </div>
          )}
          <div className="min-h-0 flex-1">
            <DataGrid source={gridSource} />
          </div>
          <div className="flex max-h-[42%] shrink-0 flex-col gap-2 overflow-y-auto border-t border-border/70 px-3.5 py-3">
            <SectionLabel right={selectedStep ? undefined : `${rowsShown.toLocaleString()} rows in preview`}>
              {selectedStep ? `Step editor · ${selectedStep.label ?? selectedStep.transformId}` : "Step editor"}
            </SectionLabel>
            <StepInspector
              step={selectedStep}
              previewDf={stepInputDf}
              onParamsChange={updateStepParams}
              projectId={projectId}
              engine={engine}
              excludeDatasetId={datasetId}
              sampleRows={session.sampleRows}
              parameters={session.pipeline.parameters ?? []}
              parameterValues={parameterValues}
              parameterIssues={selectedStepIssues}
            />
          </div>
          <CodeDrawer
            folding={folding}
            sql={folding.sql}
            pandas={pandas}
            engine={engine}
            stepCount={session.pipeline.steps.length}
            onAddSteps={addSteps}
            onReplaceSteps={replaceSteps}
            resolveDatasetIdByName={resolveDatasetIdByName}
          />
        </div>

        {/* ── Applied steps ── */}
        <aside className="flex w-[250px] shrink-0 flex-col gap-3 overflow-y-auto p-3">
          <AppliedStepsList
            steps={session.pipeline.steps}
            previewAtStep={session.previewAtStep}
            folding={folding}
            failedStepId={previewFailedStepId}
            failedError={previewFailedError}
            selectedStepId={selectedStepId}
            onSelectStep={(stepId, index) => {
              setSelectedStepId(stepId);
              setPreviewAtStep(index);
            }}
            onToggleStep={toggleStepEnabled}
            onRemoveStep={(stepId) => {
              removeStep(stepId);
              if (selectedStepId === stepId) setSelectedStepId(null);
            }}
            onReorder={moveStep}
          />
          <Panel className="mt-auto flex flex-col gap-[5px] bg-foreground/[0.03] px-[11px] py-2.5 font-mono text-[11px] text-muted-foreground">
            <span>
              output: <span className="text-foreground/90">new version v{nextVersionNumber}</span>
            </span>
            <span>
              runs: <span className="text-foreground/90">{fullyFoldsToSql ? "fully in SQL" : folding.foldedCount > 0 ? `${folding.foldedCount} in SQL, rest in JS` : "in JS"}</span>
            </span>
            <span className="text-muted-foreground/70">
              {previewMode === "full" ? `preview is all ${rowsShown.toLocaleString()} rows` : `preview is a ${formatCompact(baseSampleDf.rowCount)} sample`} · full run on Apply
            </span>
          </Panel>
        </aside>
      </div>
    </HubScreen>
  );
}
