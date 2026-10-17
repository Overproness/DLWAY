// Copilot tools for the Pipelines module (plan §7.11). They use the same services as the UI — the
// definition store, the graph validators, the run coordinator — so the Copilot can never do
// something the editor can't. What they deliberately can NOT do: publish a pipeline, trust code, or
// schedule anything (a person does those in the editor). The heavy modules (adapters, coordinator)
// are imported when a tool runs, so the Copilot's own bundle stays small.

import { z } from "zod";
import { getActiveProjectId, getProjectAssets } from "@/lib/project-store";
import { operationLabel } from "@/lib/pipelines/operations/operationInfo";
import { ASSET_NODE_TYPES } from "@/lib/pipelines/operations/nodeFromAsset";
import { resolveRunParameters, validateParameterDefinitions } from "@/lib/pipelines/parameters";
import { extrasOf } from "@/lib/pipelines/nodeExtras";
import type { PipelineDefinition, PipelineEdge, PipelineNode, PipelineParameter, ValidateIssue } from "@/lib/pipelines/types";
import { errorResult, okResult, type ToolModule } from "./tool-module";

const MAX_OUTPUT_CHARS = 30_000;
const RUN_WAIT_MS = 25_000;
const NO_PROJECT = "No project is open, so there are no pipelines to work with.";

function fit(text: string): string {
  return text.length <= MAX_OUTPUT_CHARS ? text : `${text.slice(0, MAX_OUTPUT_CHARS)}\n[…output truncated]`;
}

function json(value: unknown): string {
  return fit(JSON.stringify(value, null, 2));
}

type Found = { ok: true; definition: PipelineDefinition } | { ok: false; message: string };

/** A pipeline by id, or by name when the name is unambiguous. */
async function findPipeline(projectId: string, reference: string): Promise<Found> {
  const { listDefinitionsByProject } = await import("@/lib/pipelines/definitions/revisionStore");
  const all = (await listDefinitionsByProject(projectId)).filter((d) => !d.archived);
  const byId = all.find((d) => d.id === reference);
  if (byId) return { ok: true, definition: byId };
  const wanted = reference.trim().toLowerCase();
  const byName = all.filter((d) => d.name.trim().toLowerCase() === wanted);
  if (byName.length === 1) return { ok: true, definition: byName[0] };
  if (byName.length > 1) {
    return { ok: false, message: `Several pipelines are named "${reference}", use one of these ids: ${byName.map((d) => d.id).join(", ")}.` };
  }
  return { ok: false, message: `No pipeline "${reference}" in this project. Known pipelines: ${all.map((d) => d.name).join(", ") || "(none)"}.` };
}

function stepView(node: PipelineNode) {
  const { projectId: _projectId, trust: _trust, ...config } = (node.config ?? {}) as Record<string, unknown>;
  void _projectId;
  void _trust;
  return {
    id: node.id,
    operation: node.operationId,
    label: operationLabel(node.operationId),
    config,
    ...(node.parameterBindings && Object.keys(node.parameterBindings).length > 0 ? { takesFromParameters: node.parameterBindings } : {}),
    ...(node.timeoutMs !== undefined ? { timeLimitMinutes: +(node.timeoutMs / 60_000).toFixed(2) } : {}),
    ...(node.retryPolicy !== undefined ? { maxAttempts: node.retryPolicy.maxAttempts } : {}),
  };
}

function connectionView(edge: PipelineEdge) {
  return { from: `${edge.sourceNodeId}.${edge.sourcePort}`, to: `${edge.targetNodeId}.${edge.targetPort}` };
}

/** What is wrong with a graph before it runs: its shape, then each step's own settings. */
async function checkGraph(projectId: string, definitionId: string, nodes: PipelineNode[], edges: PipelineEdge[], parameters: PipelineParameter[] = []): Promise<string[]> {
  await import("@/lib/pipelines/adapters");
  const { validatePipelineGraph } = await import("@/lib/pipelines/graph/validate");
  const { validateNodeConfigs } = await import("@/lib/pipelines/graph/validateNodes");
  const graph = validatePipelineGraph({ id: "preview", projectId, definitionId, revisionNumber: 0, contentHash: "", nodes, edges, dependencySnapshots: [], requiredCapabilities: [], createdAt: 0 });
  const nodeIssues = await validateNodeConfigs(nodes, edges);
  const all: ValidateIssue[] = [...graph.issues, ...nodeIssues];
  const found = all.map((issue) => `${issue.severity}: ${issue.message}`);
  // A step bound to a setting or parameter that isn't there would stop every run.
  const bound = resolveRunParameters({ nodes, parameterSchema: parameters }, undefined);
  if (!bound.ok) found.push(...bound.issues.map((message) => `error: ${message}`));
  return found;
}

// ── pipelines_list ────────────────────────────────────────────────────────────────────────────────

export const pipelinesListTool: ToolModule = {
  definition: {
    name: "pipelines_list",
    description: "List the pipelines in the open project: name, id, whether it is a draft / published / has unpublished changes, its schedule, and how its latest run went.",
    input_schema: { type: "object", properties: {} },
  },
  async execute() {
    const projectId = getActiveProjectId();
    if (!projectId) return errorResult(NO_PROJECT);
    const { listDefinitionsByProject, definitionStatus } = await import("@/lib/pipelines/definitions/revisionStore");
    const { queryRunsByProject } = await import("@/lib/pipelines/runs/store");
    const { describeTrigger } = await import("@/lib/pipelines/triggers");
    const definitions = (await listDefinitionsByProject(projectId)).filter((d) => !d.archived).sort((a, b) => b.updatedAt - a.updatedAt);
    if (definitions.length === 0) return okResult("No pipelines in this project yet.");
    const latest = new Map<string, Awaited<ReturnType<typeof queryRunsByProject>>[number]>();
    for (const run of await queryRunsByProject(projectId)) {
      const seen = latest.get(run.definitionId);
      if (!seen || run.createdAt > seen.createdAt) latest.set(run.definitionId, run);
    }
    return okResult(
      json(
        definitions.map((d) => {
          const run = latest.get(d.id);
          return {
            id: d.id,
            name: d.name,
            status: definitionStatus(d),
            steps: d.draft?.nodes.length,
            runsAutomatically: describeTrigger(d.trigger) ?? undefined,
            lastRun: run ? { id: run.id, status: run.status, at: new Date(run.createdAt).toISOString(), note: run.failureSummary } : null,
          };
        }),
      ),
    );
  },
};

// ── pipelines_get ─────────────────────────────────────────────────────────────────────────────────

const getSchema = z.object({ pipeline: z.string().min(1) });

export const pipelinesGetTool: ToolModule = {
  definition: {
    name: "pipelines_get",
    description:
      "Show one pipeline: its steps (operation + settings), how they connect, and what is wrong with it if anything (validation issues). Shows the draft when there is one, else the published version.",
    input_schema: {
      type: "object",
      properties: { pipeline: { type: "string", description: "Pipeline id or exact name." } },
      required: ["pipeline"],
    },
  },
  async execute(rawInput) {
    const parsed = getSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const projectId = getActiveProjectId();
    if (!projectId) return errorResult(NO_PROJECT);
    const found = await findPipeline(projectId, parsed.data.pipeline);
    if (!found.ok) return errorResult(found.message);
    const { definition } = found;
    const { currentGraph } = await import("@/lib/pipelines/definitions/currentGraph");
    const graph = await currentGraph(definition);
    if (!graph) return okResult(json({ id: definition.id, name: definition.name, steps: [], note: "This pipeline has no steps saved yet." }));
    const { definitionStatus } = await import("@/lib/pipelines/definitions/revisionStore");
    const { describeTrigger } = await import("@/lib/pipelines/triggers");
    const issues = await checkGraph(projectId, definition.id, graph.nodes, graph.edges, graph.parameters);
    return okResult(
      json({
        id: definition.id,
        name: definition.name,
        status: definitionStatus(definition),
        showing: graph.source,
        runsAutomatically: describeTrigger(definition.trigger) ?? undefined,
        parameters: graph.parameters.length > 0 ? graph.parameters : undefined,
        steps: graph.nodes.map(stepView),
        connections: graph.edges.map(connectionView),
        issues: issues.length > 0 ? issues : "none",
      }),
    );
  },
};

// ── pipelines_run_summary ─────────────────────────────────────────────────────────────────────────

const runSummarySchema = z.object({ pipeline: z.string().min(1), run: z.string().optional() });

export const pipelinesRunSummaryTool: ToolModule = {
  definition: {
    name: "pipelines_run_summary",
    description:
      "Explain how a pipeline run went: overall status, why it failed or was stopped, and each step's outcome, warnings and outputs (labels only. No data rows). Defaults to the pipeline's latest run.",
    input_schema: {
      type: "object",
      properties: {
        pipeline: { type: "string", description: "Pipeline id or exact name." },
        run: { type: "string", description: "A run id from pipelines_list; omit for the latest run." },
      },
      required: ["pipeline"],
    },
  },
  async execute(rawInput) {
    const parsed = runSummarySchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const projectId = getActiveProjectId();
    if (!projectId) return errorResult(NO_PROJECT);
    const found = await findPipeline(projectId, parsed.data.pipeline);
    if (!found.ok) return errorResult(found.message);
    const { queryRunsByProject, getNodeRuns } = await import("@/lib/pipelines/runs/store");
    const { getRevision } = await import("@/lib/pipelines/definitions/revisionStore");
    const runs = (await queryRunsByProject(projectId)).filter((r) => r.definitionId === found.definition.id).sort((a, b) => b.createdAt - a.createdAt);
    const run = parsed.data.run ? runs.find((r) => r.id === parsed.data.run) : runs[0];
    if (!run) return okResult(parsed.data.run ? `No run "${parsed.data.run}" for this pipeline.` : `"${found.definition.name}" has not been run yet.`);

    const revision = await getRevision(run.revisionId);
    const operationOf = new Map((revision?.nodes ?? []).map((n) => [n.id, n.operationId]));
    const nodeRuns = await getNodeRuns(run.id);
    const order = new Map((revision?.nodes ?? []).map((n, i) => [n.id, i]));
    nodeRuns.sort((a, b) => (order.get(a.nodeId) ?? 0) - (order.get(b.nodeId) ?? 0));
    const trigger = (run.triggerContext as { kind?: string } | undefined)?.kind ?? "manual";
    return okResult(
      json({
        run: run.id,
        pipeline: found.definition.name,
        status: run.status,
        startedBy: trigger,
        startedAt: new Date(run.createdAt).toISOString(),
        finishedAt: ["queued", "validating", "running", "cancelling"].includes(run.status) ? undefined : new Date(run.updatedAt).toISOString(),
        note: run.failureSummary,
        steps: nodeRuns.map((n) => ({
          id: n.nodeId,
          operation: operationOf.has(n.nodeId) ? operationLabel(operationOf.get(n.nodeId)!) : undefined,
          status: n.status,
          seconds: n.startedAt && n.endedAt ? Math.round((n.endedAt - n.startedAt) / 100) / 10 : undefined,
          error: n.errorMessage,
          warnings: n.warnings && n.warnings.length > 0 ? n.warnings : undefined,
          produced: n.outputCommitRefs.map((ref) => (ref.label ? `${ref.kind}: ${ref.label}` : ref.kind)),
        })),
      }),
    );
  },
};

// ── pipelines_operations / pipelines_assets ───────────────────────────────────────────────────────

const OPERATION_ASSET_HINT: Record<string, string> = {
  "dataHub.readDataset": 'Give it as { "asset": { "type": "dataSource", "id": "<dataset id>" } } (latest version) or "datasetVersion" to pin one.',
  "dataHub.applyRecipe": 'Give it as { "asset": { "type": "transformRecipe", "id": "<recipe id>" } }.',
  "prepFlow.runGraph": 'Give it as { "asset": { "type": "prepFlow", "id": "<PrepFlow workflow id>" } }.',
  "ml.readFitted": 'Give it as { "asset": { "type": "fittedPreprocessing", "id": "<id>" } }.',
  "ml.readModel": 'Give it as { "asset": { "type": "modelArtifact", "id": "<model id>" } }.',
  "ml.trainModelGraph": 'Give it as { "asset": { "type": "modelGraph", "id": "<model graph id>" } }.',
  "ml.tuneClassical": 'Give it as { "asset": { "type": "modelGraph", "id": "<id of a graph built around a classical-ML node>" } } and add "method", "trials", "validation", "seed" to its config. It searches settings of that model on the validation rows (never the test rows) and hands on the study with the best settings; it does not change the graph.',
  "ml.tuneNeural": 'Set "modelGraphAssetId" in its config to the id of a neural-network graph (pipelines_assets lists them) and add "method", "trials", "seed". It trains the network with many settings on the train rows, scores each on the validation rows (never the test rows), stops poor trials early and hands on the study with the best settings; it does not change the graph.',
  "ml.trainClassical": 'Give it as { "asset": { "type": "modelGraph", "id": "<id of a graph built around a classical-ML node>" } }, dropping such a graph makes this step, not a neural-network training step. It scores the model (metrics only).',
};

export const pipelinesOperationsTool: ToolModule = {
  definition: {
    name: "pipelines_operations",
    description:
      "List the kinds of step a pipeline can contain: each one's operation id, what it takes in and puts out (ports), and an example of its settings. Use it before pipelines_save_draft.",
    input_schema: { type: "object", properties: {} },
  },
  async execute() {
    const projectId = getActiveProjectId();
    if (!projectId) return errorResult(NO_PROJECT);
    await import("@/lib/pipelines/adapters");
    const { listOperationAdapters } = await import("@/lib/pipelines/adapters/registry");
    const { STEP_PALETTE } = await import("@/lib/pipelines/operations/stepPalette");
    const example = new Map(
      STEP_PALETTE.map((step) => {
        const { projectId: _projectId, trust: _trust, ...config } = step.defaultConfig(projectId) as Record<string, unknown>;
        void _projectId;
        void _trust;
        return [step.operationId, { about: step.detail, exampleConfig: config }] as const;
      }),
    );
    return okResult(
      json(
        listOperationAdapters().map((adapter) => ({
          operation: adapter.operationId,
          label: operationLabel(adapter.operationId),
          takes: adapter.inputPorts.map((p) => `${p.name}: ${p.kind}${p.required ? "" : " (optional)"}`),
          gives: adapter.outputPorts.map((p) => `${p.name}: ${p.kind}`),
          ...(example.get(adapter.operationId) ?? { about: OPERATION_ASSET_HINT[adapter.operationId] }),
        })),
      ),
    );
  },
};

const ASSET_LIST_TYPES = new Set<string>(ASSET_NODE_TYPES.filter((t) => t !== "datasetVersion"));

export const pipelinesAssetsTool: ToolModule = {
  definition: {
    name: "pipelines_assets",
    description:
      "List the project's existing work that a pipeline step can be made from, datasets, saved PrepFlow workflows, transform recipes, model graphs, trained models, fitted preprocessing, fine-tune recipes, with the ids pipelines_save_draft needs.",
    input_schema: { type: "object", properties: {} },
  },
  async execute() {
    const projectId = getActiveProjectId();
    if (!projectId) return errorResult(NO_PROJECT);
    const assets = getProjectAssets(projectId).filter((a) => ASSET_LIST_TYPES.has(a.type) && a.status !== "archived");
    if (assets.length === 0) return okResult("Nothing in this project can be used as a pipeline step yet.");
    return okResult(json(assets.map((a) => ({ type: a.type, id: a.id, name: a.name }))));
  },
};

// ── pipelines_save_draft ──────────────────────────────────────────────────────────────────────────

const stepSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z][\w-]{0,39}$/, "Step ids start with a letter and use letters, digits, _ or -."),
    operation: z.string().optional(),
    asset: z.object({ type: z.enum(ASSET_NODE_TYPES), id: z.string().min(1) }).optional(),
    config: z.record(z.string(), z.unknown()).optional(),
    bind: z.record(z.string().max(200), z.string().max(40)).optional(),
  })
  .refine((s) => !!s.operation !== !!s.asset, { message: "Give each step exactly one of `operation` or `asset`." });

const connectionSchema = z.object({ from: z.string(), to: z.string(), fromPort: z.string().optional(), toPort: z.string().optional() });

const parameterInputSchema = z.object({
  name: z.string(),
  type: z.enum(["string", "number", "boolean", "enum"]),
  default: z.union([z.string(), z.number(), z.boolean()]),
  label: z.string().optional(),
  description: z.string().optional(),
  options: z.array(z.string()).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  integer: z.boolean().optional(),
});

const saveDraftSchema = z.object({
  pipeline: z.string().optional(),
  parameters: z.array(parameterInputSchema).max(30).optional(),
  name: z.string().min(1).max(120),
  steps: z.array(stepSchema).min(1).max(40),
  connections: z.array(connectionSchema).max(120).default([]),
});

export const pipelinesSaveDraftTool: ToolModule = {
  definition: {
    name: "pipelines_save_draft",
    description:
      "Create a pipeline draft, or replace the draft of an existing one. It only SAVES a draft: nothing is published, run or scheduled, and code steps stay untrusted until the user trusts them in the editor. " +
      "Each step is either `operation` (an id from pipelines_operations, with optional `config` keys that replace the example's) or `asset` (existing work from pipelines_assets). " +
      "`connections` join steps by id, e.g. { from: 'read', to: 'split' }; name `fromPort`/`toPort` when a step has more than one. " +
      "`parameters` define values a run can change (number/string/boolean/enum, each with a default); a step's `bind` maps one of its existing settings (a path like 'randomSeed' or 'output.name') to a parameter name. Leave `parameters`/`bind` out on an update to keep what is there. Returns problems to fix, if any.",
    input_schema: {
      type: "object",
      properties: {
        pipeline: { type: "string", description: "Existing pipeline id or exact name to replace the draft of; omit to create a new pipeline." },
        name: { type: "string" },
        parameters: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "Letters, digits and _, starting with a letter." },
              type: { type: "string", enum: ["number", "string", "boolean", "enum"] },
              default: { description: "The value used when a run doesn't say otherwise." },
              options: { type: "array", items: { type: "string" }, description: "For an enum: the allowed values." },
              min: { type: "number" },
              max: { type: "number" },
              integer: { type: "boolean", description: "For a number: whole numbers only." },
            },
            required: ["name", "type", "default"],
          },
        },
        steps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Your own short id for this step, e.g. read, split." },
              operation: { type: "string", description: "An operation id from pipelines_operations." },
              asset: {
                type: "object",
                properties: { type: { type: "string", enum: [...ASSET_NODE_TYPES] }, id: { type: "string" } },
                required: ["type", "id"],
              },
              config: { type: "object", description: "Settings that replace the operation's example settings (projectId is added for you)." },
              bind: { type: "object", description: "Setting path -> parameter name, e.g. { \"randomSeed\": \"seed\" }. The setting must exist in the step's settings." },
            },
            required: ["id"],
          },
        },
        connections: {
          type: "array",
          items: {
            type: "object",
            properties: { from: { type: "string" }, to: { type: "string" }, fromPort: { type: "string" }, toPort: { type: "string" } },
            required: ["from", "to"],
          },
        },
      },
      required: ["name", "steps"],
    },
  },
  async execute(rawInput, ctx) {
    const parsed = saveDraftSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const input = parsed.data;
    const projectId = getActiveProjectId();
    if (!projectId) return errorResult(NO_PROJECT);

    let existing: PipelineDefinition | undefined;
    if (input.pipeline) {
      const found = await findPipeline(projectId, input.pipeline);
      if (!found.ok) return errorResult(found.message);
      existing = found.definition;
    }

    await import("@/lib/pipelines/adapters");
    const { getOperationAdapter } = await import("@/lib/pipelines/adapters/registry");
    const { STEP_PALETTE } = await import("@/lib/pipelines/operations/stepPalette");
    const { nodeFromAsset } = await import("@/lib/pipelines/operations/nodeFromAsset");

    const problems: string[] = [];
    // Parameters: what was given, else what the pipeline already has.
    const parameters = (input.parameters as PipelineParameter[] | undefined) ?? existing?.draft?.parameters ?? [];
    if (input.parameters) problems.push(...validateParameterDefinitions(parameters));
    const ids = new Set<string>();
    const previousNodes = new Map((existing?.draft?.nodes ?? []).map((n) => [n.id, n]));
    const nodes: PipelineNode[] = [];

    for (const step of input.steps) {
      if (ids.has(step.id)) {
        problems.push(`Two steps share the id "${step.id}".`);
        continue;
      }
      ids.add(step.id);

      let operationId: string;
      let base: Record<string, unknown>;
      if (step.asset) {
        const made = await nodeFromAsset(projectId, step.asset.type, step.asset.id);
        if (!made) {
          problems.push(`Step "${step.id}": the ${step.asset.type} "${step.asset.id}" wasn't found in this project, or can't be used as a step (see pipelines_assets).`);
          continue;
        }
        operationId = made.operationId;
        base = made.config as unknown as Record<string, unknown>;
      } else {
        operationId = step.operation!;
        const palette = STEP_PALETTE.find((s) => s.operationId === operationId);
        if (!palette && !getOperationAdapter(operationId)) {
          problems.push(`Step "${step.id}": "${operationId}" isn't a known operation (see pipelines_operations).`);
          continue;
        }
        base = (palette ? palette.defaultConfig(projectId) : {}) as Record<string, unknown>;
      }
      const adapter = getOperationAdapter(operationId);
      if (!adapter) {
        problems.push(`Step "${step.id}": "${operationId}" isn't a known operation.`);
        continue;
      }

      // The Copilot never grants trust to code: any `trust` it supplies is dropped, and the trust a
      // person already gave the same step is kept (it stops applying by itself if the code changed).
      const { trust: _supplied, ...supplied } = (step.config ?? {}) as Record<string, unknown>;
      void _supplied;
      const config: Record<string, unknown> = { ...base, ...supplied, projectId };
      delete config.trust;
      const before = previousNodes.get(step.id);
      const previousTrust = before?.operationId === operationId ? (before.config as { trust?: unknown } | undefined)?.trust : undefined;
      if (previousTrust) config.trust = previousTrust;

      // A step's parameter bindings: what was given, else what the same step already had.
      const bindings = step.bind ?? (before?.operationId === operationId ? before.parameterBindings : undefined);

      nodes.push({
        id: step.id,
        operationId,
        operationVersion: adapter.operationVersion,
        config,
        ...(bindings && Object.keys(bindings).length > 0 ? { parameterBindings: bindings } : {}),
        // A time limit a person set on the same step is kept (the Copilot can't set one).
        ...(before?.operationId === operationId && before.timeoutMs !== undefined ? { timeoutMs: before.timeoutMs } : {}),
        ...(before?.operationId === operationId && before.retryPolicy !== undefined ? { retryPolicy: before.retryPolicy } : {}),
        // so are its notes, the steps it waits for, its failure handling and its breakpoint
        ...(before ? extrasOf(before) : {}),
        inputs: [],
        outputs: [],
      });
    }

    const edges: PipelineEdge[] = [];
    for (const c of input.connections) {
      const source = nodes.find((n) => n.id === c.from);
      const target = nodes.find((n) => n.id === c.to);
      if (!source || !target) {
        problems.push(`Connection ${c.from} → ${c.to}: ${!source ? `"${c.from}"` : `"${c.to}"`} isn't one of the steps that could be built.`);
        continue;
      }
      const { portsOf } = await import("@/lib/pipelines/adapters/registry");
      const outs = portsOf(source.operationId, source.config)?.outputs ?? [];
      const ins = portsOf(target.operationId, target.config)?.inputs ?? [];
      const fromPort = c.fromPort ?? (outs.length === 1 ? outs[0].name : undefined);
      const toPort = c.toPort ?? (ins.length === 1 ? ins[0].name : undefined);
      if (!fromPort) {
        problems.push(`Connection ${c.from} → ${c.to}: "${c.from}" has several outputs (${outs.map((p) => p.name).join(", ")}), say which with fromPort.`);
        continue;
      }
      if (!toPort) {
        problems.push(`Connection ${c.from} → ${c.to}: "${c.to}" has several inputs (${ins.map((p) => p.name).join(", ")}), say which with toPort.`);
        continue;
      }
      if (!outs.some((p) => p.name === fromPort)) {
        problems.push(`Connection ${c.from} → ${c.to}: "${c.from}" has no output "${fromPort}" (it has ${outs.map((p) => p.name).join(", ") || "none"}).`);
        continue;
      }
      if (!ins.some((p) => p.name === toPort)) {
        problems.push(`Connection ${c.from} → ${c.to}: "${c.to}" has no input "${toPort}" (it has ${ins.map((p) => p.name).join(", ") || "none"}).`);
        continue;
      }
      edges.push({ sourceNodeId: c.from, sourcePort: fromPort, targetNodeId: c.to, targetPort: toPort, kind: "data" });
    }

    // A step or connection that could not be built means the draft would silently differ from what
    // was asked for — nothing is saved then, so the request can be corrected and repeated whole.
    if (problems.length > 0) return errorResult(`Nothing was saved. Fix these and call again:\n- ${problems.join("\n- ")}`);

    const outline = [
      "Steps:",
      ...nodes.map((n) => `  ${n.id}: ${operationLabel(n.operationId)}`),
      edges.length > 0 ? "Connections:" : "",
      ...edges.map((e) => `  ${e.sourceNodeId}.${e.sourcePort} → ${e.targetNodeId}.${e.targetPort}`),
      parameters.length > 0 ? `Parameters: ${parameters.map((p) => `${p.name} (${p.type}, default ${String(p.default)})`).join(", ")}` : "",
      "",
      "This only saves a draft. Nothing is published, run or scheduled.",
    ]
      .filter((line, i, all) => line !== "" || all[i - 1] !== "")
      .join("\n");
    const decision = await ctx.requestPermission({
      tool: "pipelines_save_draft",
      summary: existing ? `Replace the draft of pipeline "${existing.name}"` : `Save a new pipeline draft "${input.name}"`,
      detail: { code: outline },
    });
    if (!decision.allow) return errorResult(`The user declined this action.${decision.reason ? ` Reason: ${decision.reason}` : ""}`);

    const { saveDraft } = await import("@/lib/pipelines/definitions/revisionStore");
    const keptIds = new Set(nodes.map((n) => n.id));
    const layout = Object.fromEntries(Object.entries(existing?.draft?.layout ?? {}).filter(([id]) => keptIds.has(id)));
    const saved = await saveDraft({ projectId, definitionId: existing?.id, name: input.name, nodes, edges, parameters, layout });
    const issues = await checkGraph(projectId, saved.id, nodes, edges, parameters);
    const hasCode = nodes.some((n) => n.operationId === "code.runScript");

    return okResult(
      [
        `Saved draft "${saved.name}" (id ${saved.id}) with ${nodes.length} step${nodes.length === 1 ? "" : "s"} and ${edges.length} connection${edges.length === 1 ? "" : "s"}.`,
        "It is only a draft: nothing was published or run. The user opens it in Pipelines to review it, then uses Publish & Run.",
        hasCode ? "Code steps only run after the user trusts their exact code in the step's settings." : "",
        issues.length > 0 ? `Problems still to fix (edit the draft and call again):\n- ${issues.join("\n- ")}` : "No validation problems found.",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  },
};

// ── pipelines_run ─────────────────────────────────────────────────────────────────────────────────

const runSchema = z.object({ pipeline: z.string().min(1), fromStep: z.string().min(1).optional(), parameters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional() });

export const pipelinesRunTool: ToolModule = {
  definition: {
    name: "pipelines_run",
    description:
      "Run a pipeline's PUBLISHED version now (never a draft, a person publishes in the editor). It starts the run and waits briefly; long runs keep going, so follow up with pipelines_run_summary. " +
      "Steps write real outputs (new dataset versions, models), so only run when the user asked for it.",
    input_schema: {
      type: "object",
      properties: {
        pipeline: { type: "string", description: "Pipeline id or exact name." },
        parameters: { type: "object", description: "Values for this run's parameters, by name (see pipelines_get); anything left out uses its default." },
        fromStep: { type: "string", description: "A step id (see pipelines_get): run that step and everything after it, reusing the earlier steps' results from the last run. Refused if those results are no longer valid." },
      },
      required: ["pipeline"],
    },
  },
  async execute(rawInput, ctx) {
    const parsed = runSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const projectId = getActiveProjectId();
    if (!projectId) return errorResult(NO_PROJECT);
    const found = await findPipeline(projectId, parsed.data.pipeline);
    if (!found.ok) return errorResult(found.message);
    const { definition } = found;
    if (!definition.publishedRevisionId) {
      return errorResult(`"${definition.name}" has never been published. The user needs to open it in Pipelines and use Publish & Run first.`);
    }

    const { queryRunsByProject } = await import("@/lib/pipelines/runs/store");
    const busy = (await queryRunsByProject(projectId)).some(
      (r) => r.definitionId === definition.id && ["queued", "validating", "running", "cancelling"].includes(r.status),
    );
    if (busy) return errorResult(`"${definition.name}" already has a run in progress. Use pipelines_run_summary to follow it.`);

    const decision = await ctx.requestPermission({
      tool: "pipelines_run",
      summary: parsed.data.fromStep ? `Run pipeline "${definition.name}" from step "${parsed.data.fromStep}"` : `Run pipeline "${definition.name}" now`,
      detail: {
        code:
          `Runs the published version of "${definition.name}".\nIts steps write real outputs, new dataset versions, models, files, into this project.` +
          (parsed.data.parameters && Object.keys(parsed.data.parameters).length > 0 ? `\nParameters: ${Object.entries(parsed.data.parameters).map(([k, v]) => `${k} = ${String(v)}`).join(", ")}` : ""),
      },
    });
    if (!decision.allow) return errorResult(`The user declined this action.${decision.reason ? ` Reason: ${decision.reason}` : ""}`);

    await import("@/lib/pipelines/adapters");
    const { startRun, awaitRunTerminal } = await import("@/lib/pipelines/runtime/coordinator");
    const { definitionStatus } = await import("@/lib/pipelines/definitions/revisionStore");
    const started = await startRun({ projectId, revisionId: definition.publishedRevisionId, parameterValues: parsed.data.parameters, fromNodeId: parsed.data.fromStep, triggerContext: { kind: "manual", via: "copilot" } });
    if (!started.ok) return errorResult(`It could not start:\n- ${started.issues.map((i) => i.message).join("\n- ")}`);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const finished = await Promise.race([
      awaitRunTerminal(started.runId).then((run) => run.status as string),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), RUN_WAIT_MS);
        ctx.abortSignal.addEventListener("abort", () => resolve(null), { once: true });
      }),
    ]);
    if (timer) clearTimeout(timer);

    const note = definitionStatus(definition) === "unpublished-changes" ? " (the published version ran; the draft has newer, unpublished changes)" : "";
    return okResult(
      finished
        ? `Run ${started.runId} finished: ${finished}${note}. Call pipelines_run_summary for the per-step details.`
        : `Run ${started.runId} started and is still going${note}. Call pipelines_run_summary to check on it.`,
    );
  },
};
