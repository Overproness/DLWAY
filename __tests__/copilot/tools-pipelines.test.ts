// The Copilot's pipeline tools use the real definition store, validators and run coordinator — these
// tests check what they promise: reading is free, saving only ever writes a DRAFT (after asking), the
// Copilot can't grant trust to code, and running needs a published pipeline plus approval.
//
// lib/project-store's lock exports are mocked to "leader" for the same reason coordinator.test.ts
// gives: Node's native navigator.locks would otherwise leak a lock between tests.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../lib/dataHub/model/types";
import type { PreprocessingPipeline } from "../../lib/ml/preprocessing/types";
import type { PipelineNode } from "../../lib/pipelines/types";
import type { PermissionDecision, PermissionRequest } from "../../lib/copilot/types";
import { makeMockContext } from "./mock-context";

let mockedActiveProjectId: string | null = null;

vi.mock("@/lib/project-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/project-store")>();
  return {
    ...actual,
    setActiveProjectId: (id: string | null) => {
      mockedActiveProjectId = id;
      actual.setActiveProjectId(id);
    },
    getActiveProjectId: () => mockedActiveProjectId,
    getProjectLockState: () => "leader" as const,
    subscribeProjectLock: () => () => {},
  };
});

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../lib/dataHub/formats/index");
  const projectStore = await import("../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  const tools = await import("../../lib/copilot/tools/pipelines");
  const revisionStore = await import("../../lib/pipelines/definitions/revisionStore");
  return { projectStore, tools, revisionStore };
}

type Env = Awaited<ReturnType<typeof freshEnv>>;

const allow = () => vi.fn(async (_req: PermissionRequest): Promise<PermissionDecision> => ({ allow: true }));
const text = (r: { content: unknown }) => (typeof r.content === "string" ? r.content : JSON.stringify(r.content));

async function savedDraft(env: Env, name: string) {
  const all = await env.revisionStore.listDefinitionsByProject("proj-1");
  return all.find((d) => d.name === name);
}

describe("Copilot pipeline tools, reading", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
    mockedActiveProjectId = null;
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("says so when no project is open", async () => {
    const env = await freshEnv();
    env.projectStore.setActiveProjectId(null);
    const r = await env.tools.pipelinesListTool.execute({}, makeMockContext());
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("No project is open");
  });

  it("lists pipelines with their publish status, and reports an empty project plainly", async () => {
    const env = await freshEnv();
    expect(text(await env.tools.pipelinesListTool.execute({}, makeMockContext()))).toContain("No pipelines in this project yet");

    await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Draft one", nodes: [], edges: [], layout: {} });
    const listed = JSON.parse(text(await env.tools.pipelinesListTool.execute({}, makeMockContext())));
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ name: "Draft one", status: "draft", lastRun: null });
  });

  it("shows a pipeline's steps without internals, and finds it by name", async () => {
    const env = await freshEnv();
    const node: PipelineNode = {
      id: "split",
      operationId: "ml.splitDataset",
      operationVersion: 1,
      config: { projectId: "proj-1", trainFraction: 0.7, trust: { codeHash: "secret-ish", trustedAt: 1 } },
      inputs: [],
      outputs: [],
    };
    await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Iris split", nodes: [node], edges: [], layout: {} });
    const got = JSON.parse(text(await env.tools.pipelinesGetTool.execute({ pipeline: "iris SPLIT" }, makeMockContext())));
    expect(got.name).toBe("Iris split");
    expect(got.showing).toBe("draft");
    expect(got.steps).toHaveLength(1);
    expect(got.steps[0]).toMatchObject({ id: "split", operation: "ml.splitDataset", label: "Split Dataset" });
    expect(got.steps[0].config).toMatchObject({ trainFraction: 0.7 });
    expect(got.steps[0].config).not.toHaveProperty("projectId");
    expect(got.steps[0].config).not.toHaveProperty("trust");
    expect(Array.isArray(got.issues)).toBe(true); // an unconnected split has nothing to split
  });

  it("refuses an unknown or ambiguous pipeline name with the choices", async () => {
    const env = await freshEnv();
    await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Twin", nodes: [], edges: [], layout: {} });
    await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Twin", nodes: [], edges: [], layout: {} });
    const ambiguous = await env.tools.pipelinesGetTool.execute({ pipeline: "twin" }, makeMockContext());
    expect(ambiguous.isError).toBe(true);
    expect(text(ambiguous)).toContain("Several pipelines are named");
    const missing = await env.tools.pipelinesGetTool.execute({ pipeline: "nope" }, makeMockContext());
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain("Twin");
  });

  it("describes the available operations with ports and example settings", async () => {
    const env = await freshEnv();
    const ops = JSON.parse(text(await env.tools.pipelinesOperationsTool.execute({}, makeMockContext())));
    const split = ops.find((o: { operation: string }) => o.operation === "ml.splitDataset");
    expect(split.label).toBe("Split Dataset");
    expect(split.takes.length).toBeGreaterThan(0);
    expect(split.gives.length).toBeGreaterThan(0);
    expect(split.exampleConfig).not.toHaveProperty("projectId");
    const read = ops.find((o: { operation: string }) => o.operation === "dataHub.readDataset");
    expect(read.about).toContain("dataSource");
  });
});

describe("Copilot pipeline tools, pipelines_save_draft", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
    mockedActiveProjectId = null;
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const twoSteps = {
    name: "Copilot split",
    steps: [
      { id: "read", asset: { type: "dataSource", id: "ds-missing" } },
      { id: "split", operation: "ml.splitDataset", config: { trainFraction: 0.6, randomSeed: 7 } },
    ],
    connections: [{ from: "read", to: "split" }],
  };

  it("asks first, then saves only a draft, never a published revision", async () => {
    const env = await freshEnv();
    const requestPermission = allow();
    const r = await env.tools.pipelinesSaveDraftTool.execute(twoSteps, makeMockContext({ requestPermission }));
    expect(r.isError).toBeUndefined();
    expect(text(r)).toContain("Saved draft");
    expect(text(r)).toContain("nothing was published or run");

    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(requestPermission.mock.calls[0][0]).toMatchObject({ tool: "pipelines_save_draft", summary: expect.stringContaining("Copilot split") });

    const definition = await savedDraft(env, "Copilot split");
    expect(definition?.publishedRevisionId).toBeUndefined();
    expect(definition?.trigger).toBeUndefined();
    const nodes = definition!.draft!.nodes;
    expect(nodes.map((n) => n.id)).toEqual(["read", "split"]);
    expect(nodes[0]).toMatchObject({ operationId: "dataHub.readDataset", config: { projectId: "proj-1", datasetId: "ds-missing", policy: { policy: "latestReady" } } });
    // The model's keys replace the example's, and the project is always the open one.
    expect(nodes[1].config).toMatchObject({ projectId: "proj-1", trainFraction: 0.6, randomSeed: 7 });
    expect(definition!.draft!.edges).toHaveLength(1);
    expect(definition!.draft!.edges[0]).toMatchObject({ sourceNodeId: "read", targetNodeId: "split", kind: "data" });
  });

  it("reports what is still wrong with the saved draft, so it can be fixed", async () => {
    const env = await freshEnv();
    const r = await env.tools.pipelinesSaveDraftTool.execute(twoSteps, makeMockContext({ requestPermission: allow() }));
    expect(text(r)).toContain("Problems still to fix"); // the dataset "ds-missing" doesn't exist
  });

  it("saves nothing when the user declines", async () => {
    const env = await freshEnv();
    const requestPermission = vi.fn(async (_req: PermissionRequest): Promise<PermissionDecision> => ({ allow: false, reason: "not now" }));
    const r = await env.tools.pipelinesSaveDraftTool.execute(twoSteps, makeMockContext({ requestPermission }));
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("declined");
    expect(text(r)).toContain("not now");
    expect(await savedDraft(env, "Copilot split")).toBeUndefined();
  });

  it("saves nothing, and doesn't even ask, when a step or connection can't be built", async () => {
    const env = await freshEnv();
    const requestPermission = allow();
    const r = await env.tools.pipelinesSaveDraftTool.execute(
      {
        name: "Broken",
        steps: [
          { id: "a", operation: "no.suchOperation" },
          { id: "b", operation: "ml.splitDataset" },
        ],
        connections: [{ from: "b", to: "ghost" }],
      },
      makeMockContext({ requestPermission }),
    );
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("Nothing was saved");
    expect(text(r)).toContain('"no.suchOperation" isn\'t a known operation');
    expect(text(r)).toContain("ghost");
    expect(requestPermission).not.toHaveBeenCalled();
    expect(await savedDraft(env, "Broken")).toBeUndefined();
  });

  it("asks which port when a step has several, and rejects a port that doesn't exist", async () => {
    const env = await freshEnv();
    const ctx = makeMockContext({ requestPermission: allow() });
    const ambiguous = await env.tools.pipelinesSaveDraftTool.execute(
      {
        name: "Ports",
        steps: [
          { id: "read", asset: { type: "dataSource", id: "d" } },
          { id: "eval", operation: "ml.evaluateModel" }, // takes a model AND data
        ],
        connections: [{ from: "read", to: "eval" }],
      },
      ctx,
    );
    expect(ambiguous.isError).toBe(true);
    expect(text(ambiguous)).toMatch(/has several inputs/);

    const wrong = await env.tools.pipelinesSaveDraftTool.execute({ ...twoSteps, connections: [{ from: "read", to: "split", toPort: "nonsense" }] }, ctx);
    expect(wrong.isError).toBe(true);
    expect(text(wrong)).toContain('has no input "nonsense"');
  });

  it("builds branch, merge and stop steps with their own ports, and checks kinds through them", async () => {
    const env = await freshEnv();
    const ctx = makeMockContext({ requestPermission: allow() });
    const ops = JSON.parse(text(await env.tools.pipelinesOperationsTool.execute({}, ctx)));
    const branch = ops.find((o: { operation: string }) => o.operation === "control.branch");
    expect(branch.takes).toEqual(["value: Any", "check: Any (optional)"]);
    expect(branch.gives).toEqual(["then: Any", "else: Any"]);

    const saved = await env.tools.pipelinesSaveDraftTool.execute(
      {
        name: "Only if enough rows",
        steps: [
          { id: "read", asset: { type: "dataSource", id: "ds-missing" } },
          { id: "branch", operation: "control.branch", config: { condition: { kind: "rowCount", op: ">=", value: 50 } } },
          { id: "split", operation: "ml.splitDataset" },
          { id: "halt", operation: "control.stop", config: { outcome: "succeeded", message: "Too few rows." } },
        ],
        connections: [
          { from: "read", to: "branch", toPort: "value" },
          { from: "branch", fromPort: "then", to: "split" },
          { from: "branch", fromPort: "else", to: "halt" },
        ],
      },
      ctx,
    );
    expect(saved.isError).toBeUndefined();
    const definition = await savedDraft(env, "Only if enough rows");
    expect(definition!.draft!.nodes.find((n) => n.id === "branch")!.config).toMatchObject({ projectId: "proj-1", condition: { kind: "rowCount", op: ">=", value: 50 } });
    expect(definition!.draft!.edges.map((e) => `${e.sourceNodeId}.${e.sourcePort}>${e.targetNodeId}.${e.targetPort}`)).toEqual(["read.output>branch.value", "branch.then>split.data", "branch.else>halt.after"]);
    expect(text(saved)).not.toContain("mismatched artifact kinds"); // a dataset through a branch is still a dataset for the split

    const wrong = await env.tools.pipelinesSaveDraftTool.execute(
      {
        name: "Wrong kind",
        steps: [
          { id: "read", asset: { type: "dataSource", id: "ds-missing" } },
          { id: "branch", operation: "control.branch" },
          { id: "eval", operation: "ml.evaluateModel" },
        ],
        connections: [
          { from: "read", to: "branch", toPort: "value" },
          { from: "branch", fromPort: "then", to: "eval", toPort: "model" },
        ],
      },
      ctx,
    );
    expect(text(wrong)).toContain("mismatched artifact kinds");
  });

  it("builds a Run Pipeline step and checks it against the other pipeline", async () => {
    const env = await freshEnv();
    const ctx = makeMockContext({ requestPermission: allow() });
    const ops = JSON.parse(text(await env.tools.pipelinesOperationsTool.execute({}, ctx)));
    const nested = ops.find((o: { operation: string }) => o.operation === "pipeline.run");
    expect(nested.label).toBe("Run Pipeline");
    expect(nested.takes).toEqual(["after: Any (optional)"]);
    expect(nested.gives).toEqual(["result: Any"]);
    expect(nested.exampleConfig).toEqual({ pipelineId: "" });

    // A pipeline that was only ever a draft can't be run from another.
    const other = await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Only a draft", nodes: [], edges: [], layout: {} });
    const saved = await env.tools.pipelinesSaveDraftTool.execute({ name: "Runs another", steps: [{ id: "nest", operation: "pipeline.run", config: { pipelineId: other.id } }], connections: [] }, ctx);
    expect(saved.isError).toBeUndefined();
    expect(text(saved)).toContain("has no published version");
    const definition = await savedDraft(env, "Runs another");
    expect(definition!.draft!.nodes[0]).toMatchObject({ operationId: "pipeline.run", config: { projectId: "proj-1", pipelineId: other.id } });
  });

  it("builds a New Rows step and refuses key columns that repeat", async () => {
    const env = await freshEnv();
    const ctx = makeMockContext({ requestPermission: allow() });
    const ops = JSON.parse(text(await env.tools.pipelinesOperationsTool.execute({}, ctx)));
    const step = ops.find((o: { operation: string }) => o.operation === "data.newRows");
    expect(step.label).toBe("New Rows");
    expect(step.takes).toEqual(["data: Dataset"]);
    expect(step.gives).toEqual(["output: Dataset"]);

    const saved = await env.tools.pipelinesSaveDraftTool.execute(
      {
        name: "Only new orders",
        steps: [
          { id: "read", asset: { type: "dataSource", id: "ds-missing" } },
          { id: "new", operation: "data.newRows", config: { keyColumns: ["order_id"], includeChanged: true } },
          { id: "split", operation: "ml.splitDataset" },
        ],
        connections: [
          { from: "read", to: "new" },
          { from: "new", to: "split" },
        ],
      },
      ctx,
    );
    expect(saved.isError).toBeUndefined();
    const definition = await savedDraft(env, "Only new orders");
    expect(definition!.draft!.nodes.find((n) => n.id === "new")!.config).toMatchObject({ projectId: "proj-1", keyColumns: ["order_id"], includeChanged: true });
    expect(definition!.draft!.edges.map((e) => `${e.sourceNodeId}>${e.targetNodeId}`)).toEqual(["read>new", "new>split"]);

    const twice = await env.tools.pipelinesSaveDraftTool.execute({ name: "Twice", steps: [{ id: "new", operation: "data.newRows", config: { keyColumns: ["id", "id"] } }], connections: [] }, ctx);
    expect(text(twice)).toContain("listed twice");

    // The step that keeps a table up to date needs a key, and says so.
    const upsert = ops.find((o: { operation: string }) => o.operation === "data.upsertRows");
    expect(upsert.label).toBe("Upsert Rows");
    expect(upsert.takes).toEqual(["data: Dataset"]);
    const keyless = await env.tools.pipelinesSaveDraftTool.execute({ name: "No key", steps: [{ id: "up", operation: "data.upsertRows" }], connections: [] }, ctx);
    expect(text(keyless)).toContain("at least one key column");
    const keyed = await env.tools.pipelinesSaveDraftTool.execute({ name: "With key", steps: [{ id: "up", operation: "data.upsertRows", config: { keyColumns: ["order_id"] } }], connections: [] }, ctx);
    expect(keyed.isError).toBeUndefined();
  });

  it("rejects duplicate step ids and malformed input", async () => {
    const env = await freshEnv();
    const ctx = makeMockContext({ requestPermission: allow() });
    const dup = await env.tools.pipelinesSaveDraftTool.execute({ name: "Dup", steps: [{ id: "a", operation: "ml.splitDataset" }, { id: "a", operation: "ml.splitDataset" }] }, ctx);
    expect(dup.isError).toBe(true);
    expect(text(dup)).toContain('share the id "a"');

    const both = await env.tools.pipelinesSaveDraftTool.execute({ name: "Both", steps: [{ id: "a", operation: "ml.splitDataset", asset: { type: "dataSource", id: "x" } }] }, ctx);
    expect(both.isError).toBe(true);
    expect(text(both)).toContain("exactly one of");

    const empty = await env.tools.pipelinesSaveDraftTool.execute({ name: "", steps: [] }, ctx);
    expect(empty.isError).toBe(true);
  });

  it("replaces the draft of an existing pipeline in place and keeps the layout of surviving steps", async () => {
    const env = await freshEnv();
    const first = await env.revisionStore.saveDraft({
      projectId: "proj-1",
      name: "Mine",
      nodes: [{ id: "split", operationId: "ml.splitDataset", operationVersion: 1, config: { projectId: "proj-1" }, inputs: [], outputs: [] }],
      edges: [],
      layout: { split: { x: 40, y: 50 }, gone: { x: 1, y: 1 } },
    });
    const r = await env.tools.pipelinesSaveDraftTool.execute(
      { pipeline: "Mine", name: "Mine v2", steps: [{ id: "split", operation: "ml.splitDataset", config: { randomSeed: 1 } }] },
      makeMockContext({ requestPermission: allow() }),
    );
    expect(r.isError).toBeUndefined();
    const all = await env.revisionStore.listDefinitionsByProject("proj-1");
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe(first.id);
    expect(all[0].name).toBe("Mine v2");
    expect(all[0].draft!.layout).toEqual({ split: { x: 40, y: 50 } });
  });

  it("refuses to update a pipeline that doesn't exist instead of creating another", async () => {
    const env = await freshEnv();
    const r = await env.tools.pipelinesSaveDraftTool.execute({ pipeline: "ghost", name: "x", steps: [{ id: "a", operation: "ml.splitDataset" }] }, makeMockContext({ requestPermission: allow() }));
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('No pipeline "ghost"');
    expect(await env.revisionStore.listDefinitionsByProject("proj-1")).toHaveLength(0);
  });

  it("can never grant trust to code, and keeps the trust a person already gave the same step", async () => {
    const env = await freshEnv();
    const ctx = makeMockContext({ requestPermission: allow() });

    // A model-supplied trust record is dropped.
    await env.tools.pipelinesSaveDraftTool.execute(
      { name: "Code", steps: [{ id: "code", operation: "code.runScript", config: { code: "return rows;", trust: { codeHash: "forged", trustedAt: 1 } } }] },
      ctx,
    );
    const created = await savedDraft(env, "Code");
    expect(created!.draft!.nodes[0].config).not.toHaveProperty("trust");
    expect(created!.draft!.nodes[0].config).toMatchObject({ code: "return rows;" });

    // A person trusts the step in the editor (the editor writes `trust` into the config)…
    await env.revisionStore.saveDraft({
      projectId: "proj-1",
      definitionId: created!.id,
      name: "Code",
      nodes: [{ ...created!.draft!.nodes[0], config: { ...(created!.draft!.nodes[0].config as object), trust: { codeHash: "real-hash", trustedAt: 5 } } }],
      edges: [],
      layout: {},
    });
    // …and a later Copilot edit of the same step neither loses it (the hash check still guards changed code) nor can replace it.
    await env.tools.pipelinesSaveDraftTool.execute(
      { pipeline: created!.id, name: "Code", steps: [{ id: "code", operation: "code.runScript", config: { code: "return rows.slice(1);", trust: { codeHash: "forged", trustedAt: 9 } } }] },
      ctx,
    );
    const updated = await savedDraft(env, "Code");
    expect(updated!.draft!.nodes[0].config).toMatchObject({ code: "return rows.slice(1);", trust: { codeHash: "real-hash", trustedAt: 5 } });
  });
});

// ── running ───────────────────────────────────────────────────────────────────────────────────────

function csv(headers: string[], rows: (string | number)[][]): string {
  return [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
}

function makeFakeEngine(): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: string[][] }>();
  const parse = (t: string) => {
    const lines = t.trim().split("\n");
    return { headers: lines[0].split(","), rows: lines.slice(1).map((l) => l.split(",")) };
  };
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      for (const [name, table] of tables) {
        if (sql.includes(name)) return { columns: table.headers.map((n) => ({ name: n, type: "Utf8" })), rowCount: table.rows.length, rows: table.rows };
      }
      return { columns: [], rowCount: 0, rows: [] };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async (name, file) => {
      tables.set(name, parse(await file.text()));
    },
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

/** A published one-step pipeline (an empty recipe over a tiny dataset) that really runs. */
async function publishedPipeline(env: Env) {
  await import("../../lib/pipelines/adapters/index");
  const { useDatasetStore } = await import("../../lib/dataHub/store/datasetStore");
  const recipeStore = await import("../../lib/dataHub/transform/recipeStore");
  const opfs = await import("../../lib/dataHub/storage/opfs");
  const runner = await import("../../lib/jobs/runner");
  const { registerPipelineStepJobHandler, setPipelineStepEngineFactoryForTests } = await import("../../lib/jobs/handlers/pipelineStep");

  await useDatasetStore.getState().load("proj-1");
  const dataset = await useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
  const stored = await opfs.putBlob("proj-1", new File([csv(["id", "name"], [[1, "widget-A"]])], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 1, columnCount: 2 },
  });
  const pipeline: PreprocessingPipeline = { id: "r1", name: "r1", steps: [], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 };
  const { assetId } = await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: dataset.id, baseVersionId: version.id, pipeline });
  const node: PipelineNode = {
    id: "n1",
    operationId: "dataHub.applyRecipe",
    operationVersion: 2,
    config: { projectId: "proj-1", datasetId: dataset.id, primary: { policy: "pinned", versionId: version.id }, recipeAssetId: assetId },
    inputs: [],
    outputs: ["output"],
    binding: { projectId: "proj-1", assetId: dataset.id, policy: "pinned", expectedType: "dataSource", versionId: version.id },
  };
  const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "Tiny run", nodes: [node], edges: [], requiredCapabilities: ["manualExecution"] });
  registerPipelineStepJobHandler();
  setPipelineStepEngineFactoryForTests(async () => makeFakeEngine());
  const stop = runner.startScheduler();
  return { revision, stop };
}

describe("Copilot pipeline tools, running", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
    mockedActiveProjectId = null;
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("won't run a pipeline that was never published, and doesn't ask", async () => {
    const env = await freshEnv();
    await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Only a draft", nodes: [], edges: [], layout: {} });
    const requestPermission = allow();
    const r = await env.tools.pipelinesRunTool.execute({ pipeline: "Only a draft" }, makeMockContext({ requestPermission }));
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("never been published");
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("does not start a run the user declined", async () => {
    const env = await freshEnv();
    const { stop } = await publishedPipeline(env);
    try {
      const r = await env.tools.pipelinesRunTool.execute({ pipeline: "Tiny run" }, makeMockContext({ requestPermission: vi.fn(async (_req: PermissionRequest): Promise<PermissionDecision> => ({ allow: false })) }));
      expect(r.isError).toBe(true);
      expect(text(r)).toContain("declined");
      const runs = await (await import("../../lib/pipelines/runs/store")).queryRunsByProject("proj-1");
      expect(runs).toHaveLength(0);
    } finally {
      stop();
    }
  });

  it("runs the published version after approval, then explains the run step by step", async () => {
    const env = await freshEnv();
    const { stop } = await publishedPipeline(env);
    try {
      const requestPermission = allow();
      const ran = await env.tools.pipelinesRunTool.execute({ pipeline: "Tiny run" }, makeMockContext({ requestPermission }));
      expect(ran.isError).toBeUndefined();
      expect(requestPermission).toHaveBeenCalledWith(expect.objectContaining({ tool: "pipelines_run" }));
      expect(text(ran)).toContain("finished: succeeded");

      const summary = JSON.parse(text(await env.tools.pipelinesRunSummaryTool.execute({ pipeline: "Tiny run" }, makeMockContext())));
      expect(summary).toMatchObject({ pipeline: "Tiny run", status: "succeeded", startedBy: "manual" });
      expect(summary.steps).toHaveLength(1);
      expect(summary.steps[0]).toMatchObject({ id: "n1", operation: "Apply Recipe", status: "succeeded" });
      expect(summary.steps[0].produced.length).toBeGreaterThan(0);

      const listed = JSON.parse(text(await env.tools.pipelinesListTool.execute({}, makeMockContext())));
      expect(listed[0].lastRun.status).toBe("succeeded");
    } finally {
      stop();
    }
  });

  it("says plainly when a pipeline has not been run yet, or the run id is unknown", async () => {
    const env = await freshEnv();
    await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Fresh", nodes: [], edges: [], layout: {} });
    expect(text(await env.tools.pipelinesRunSummaryTool.execute({ pipeline: "Fresh" }, makeMockContext()))).toContain("has not been run yet");
    expect(text(await env.tools.pipelinesRunSummaryTool.execute({ pipeline: "Fresh", run: "run-x" }, makeMockContext()))).toContain('No run "run-x"');
  });
});

describe("Copilot tool registry", () => {
  it("offers the pipeline tools, classifies reads as read-only, and gates writes", async () => {
    vi.resetModules();
    const { TOOL_CLASSIFICATION, getToolDefinitions } = await import("../../lib/copilot/tools/index");
    for (const name of ["pipelines_list", "pipelines_get", "pipelines_run_summary", "pipelines_operations", "pipelines_assets"]) {
      expect(TOOL_CLASSIFICATION[name]).toBe("read_only");
    }
    expect(TOOL_CLASSIFICATION.pipelines_save_draft).toBe("file_mutating");
    expect(TOOL_CLASSIFICATION.pipelines_run).toBe("execution");

    const normal = getToolDefinitions({ pythonAvailable: true, gitAvailable: true }).map((d) => d.name);
    expect(normal).toEqual(expect.arrayContaining(["pipelines_list", "pipelines_save_draft", "pipelines_run"]));

    // Plan mode exposes only what can't change anything.
    const plan = getToolDefinitions({ pythonAvailable: true, gitAvailable: true, planMode: true }).map((d) => d.name);
    expect(plan).toEqual(expect.arrayContaining(["pipelines_list", "pipelines_get", "pipelines_run_summary"]));
    expect(plan).not.toContain("pipelines_save_draft");
    expect(plan).not.toContain("pipelines_run");
  });
});

describe("Copilot pipeline tools, parameters", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
    mockedActiveProjectId = null;
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const seed = { name: "seed", type: "number", default: 42, integer: true, min: 0 };
  const tunable = {
    name: "Tunable split",
    parameters: [seed],
    steps: [
      { id: "read", asset: { type: "dataSource", id: "ds1" } },
      { id: "split", operation: "ml.splitDataset", bind: { randomSeed: "seed" } },
    ],
    connections: [{ from: "read", to: "split" }],
  };

  it("saves parameters and the bindings to them, and pipelines_get shows both", async () => {
    const env = await freshEnv();
    const ctx = makeMockContext({ requestPermission: allow() });
    const saved = await env.tools.pipelinesSaveDraftTool.execute(tunable, ctx);
    expect(saved.isError).toBeUndefined();

    const definition = await savedDraft(env, "Tunable split");
    expect(definition!.draft!.parameters).toEqual([seed]);
    expect(definition!.draft!.nodes[1].parameterBindings).toEqual({ randomSeed: "seed" });

    const got = JSON.parse(text(await env.tools.pipelinesGetTool.execute({ pipeline: "Tunable split" }, makeMockContext())));
    expect(got.parameters).toEqual([seed]);
    expect(got.steps[1].takesFromParameters).toEqual({ randomSeed: "seed" });
  });

  it("refuses wrong parameter definitions without saving or asking", async () => {
    const env = await freshEnv();
    const requestPermission = allow();
    const r = await env.tools.pipelinesSaveDraftTool.execute({ ...tunable, parameters: [{ ...seed, default: -5 }] }, makeMockContext({ requestPermission }));
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("below the minimum");
    expect(requestPermission).not.toHaveBeenCalled();
    expect(await savedDraft(env, "Tunable split")).toBeUndefined();
  });

  it("saves, but reports, a binding to a setting the step doesn't have", async () => {
    const env = await freshEnv();
    const r = await env.tools.pipelinesSaveDraftTool.execute(
      { ...tunable, steps: [tunable.steps[0], { id: "split", operation: "ml.splitDataset", bind: { randomSeeed: "seed" } }] },
      makeMockContext({ requestPermission: allow() }),
    );
    expect(r.isError).toBeUndefined();
    expect(text(r)).toContain('"randomSeeed" isn\'t a setting of this step');
  });

  it("keeps a pipeline's parameters and a step's bindings when an update leaves them out", async () => {
    const env = await freshEnv();
    const ctx = makeMockContext({ requestPermission: allow() });
    await env.tools.pipelinesSaveDraftTool.execute(tunable, ctx);
    const first = await savedDraft(env, "Tunable split");

    // Change only a setting of the split; say nothing about parameters or bindings.
    await env.tools.pipelinesSaveDraftTool.execute(
      { pipeline: first!.id, name: "Tunable split", steps: [tunable.steps[0], { id: "split", operation: "ml.splitDataset", config: { trainFraction: 0.6 } }], connections: tunable.connections },
      ctx,
    );
    const second = await savedDraft(env, "Tunable split");
    expect(second!.draft!.parameters).toEqual([seed]);
    expect(second!.draft!.nodes[1].parameterBindings).toEqual({ randomSeed: "seed" });
    expect(second!.draft!.nodes[1].config).toMatchObject({ trainFraction: 0.6 });

    // Saying so explicitly replaces them.
    await env.tools.pipelinesSaveDraftTool.execute(
      { pipeline: first!.id, name: "Tunable split", parameters: [], steps: [tunable.steps[0], { id: "split", operation: "ml.splitDataset", bind: {} }], connections: tunable.connections },
      ctx,
    );
    const third = await savedDraft(env, "Tunable split");
    expect(third!.draft!.parameters).toBeUndefined();
    expect(third!.draft!.nodes[1].parameterBindings).toBeUndefined();
  });

  it("keeps a time limit a person set on a step, and shows it", async () => {
    const env = await freshEnv();
    const ctx = makeMockContext({ requestPermission: allow() });
    const created = await env.revisionStore.saveDraft({
      projectId: "proj-1",
      name: "Limited",
      nodes: [{ id: "eval", operationId: "ml.evaluateModel", operationVersion: 1, config: { projectId: "proj-1", partition: "test" }, timeoutMs: 120_000, inputs: [], outputs: [] }],
      edges: [],
      layout: {},
    });
    const shown = JSON.parse(text(await env.tools.pipelinesGetTool.execute({ pipeline: "Limited" }, makeMockContext())));
    expect(shown.steps[0].timeLimitMinutes).toBe(2);

    await env.tools.pipelinesSaveDraftTool.execute({ pipeline: created.id, name: "Limited", steps: [{ id: "eval", operation: "ml.evaluateModel", config: { partition: "val" } }] }, ctx);
    const after = await savedDraft(env, "Limited");
    expect(after!.draft!.nodes[0].timeoutMs).toBe(120_000);
    expect(after!.draft!.nodes[0].config).toMatchObject({ partition: "val" });
  });

  it("keeps a retry setting a person chose on a step, and shows it", async () => {
    const env = await freshEnv();
    const ctx = makeMockContext({ requestPermission: allow() });
    const created = await env.revisionStore.saveDraft({
      projectId: "proj-1",
      name: "Retrying",
      nodes: [{ id: "eval", operationId: "ml.evaluateModel", operationVersion: 1, config: { projectId: "proj-1", partition: "test" }, retryPolicy: { maxAttempts: 4 }, inputs: [], outputs: [] }],
      edges: [],
      layout: {},
    });
    const shown = JSON.parse(text(await env.tools.pipelinesGetTool.execute({ pipeline: "Retrying" }, makeMockContext())));
    expect(shown.steps[0].maxAttempts).toBe(4);

    await env.tools.pipelinesSaveDraftTool.execute({ pipeline: created.id, name: "Retrying", steps: [{ id: "eval", operation: "ml.evaluateModel", config: { partition: "val" } }] }, ctx);
    const after = await savedDraft(env, "Retrying");
    expect(after!.draft!.nodes[0].retryPolicy).toEqual({ maxAttempts: 4 });
  });

  it("passes run values through, and refuses ones the pipeline doesn't have", async () => {
    const env = await freshEnv();
    const { stop } = await publishedPipeline(env);
    try {
      const requestPermission = allow();
      const r = await env.tools.pipelinesRunTool.execute({ pipeline: "Tiny run", parameters: { seed: 7 } }, makeMockContext({ requestPermission }));
      expect(r.isError).toBe(true);
      expect(text(r)).toContain("has no parameters");
      // The prompt told the user which values were about to be used.
      expect(requestPermission.mock.calls[0][0].detail).toMatchObject({ code: expect.stringContaining("seed = 7") });
      expect(await (await import("../../lib/pipelines/runs/store")).queryRunsByProject("proj-1")).toHaveLength(0);
    } finally {
      stop();
    }
  });
});
