// Export/import of pipeline definitions. The promises under test: a file holds the steps and names
// what they use but never the project, the trust given to code, a schedule or run history; an import
// only ever creates a new DRAFT pointed at the open project, refuses anything it can't read safely,
// and reports what is missing instead of guessing.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import type { PipelineNode } from "../../../lib/pipelines/types";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const exporter = await import("../../../lib/pipelines/portability/exportDefinition");
  const importer = await import("../../../lib/pipelines/portability/importDefinition");
  return { projectStore, revisionStore, exporter, importer };
}

type Env = Awaited<ReturnType<typeof freshEnv>>;

const readNode = (datasetId: string): PipelineNode => ({
  id: "read",
  operationId: "dataHub.readDataset",
  operationVersion: 1,
  config: { projectId: "proj-a", datasetId, policy: { policy: "latestReady" } },
  inputs: [],
  outputs: [],
});
const splitNode: PipelineNode = { id: "split", operationId: "ml.splitDataset", operationVersion: 1, config: { projectId: "proj-a", trainFraction: 0.7, randomSeed: 42 }, inputs: [], outputs: [] };
const codeNode: PipelineNode = {
  id: "code",
  operationId: "code.runScript",
  operationVersion: 1,
  config: { projectId: "proj-a", runtime: "javascript", code: "return rows;", trust: { codeHash: "abc", trustedAt: 1 } },
  inputs: [],
  outputs: [],
};

function addDatasetAsset(env: Env, projectId: string, id: string, name: string) {
  return env.projectStore.upsertAsset({ id, type: "dataSource", name, status: "ready", module: "dataHub", inputs: [], metadata: {} }, projectId)!;
}

async function draftIn(env: Env, nodes: PipelineNode[], edges: { from: string; to: string }[] = []) {
  return env.revisionStore.saveDraft({
    projectId: "proj-a",
    name: "Iris flow",
    nodes,
    edges: edges.map((e) => ({ sourceNodeId: e.from, sourcePort: "output", targetNodeId: e.to, targetPort: "primary", kind: "data" as const })),
    layout: Object.fromEntries(nodes.map((n, i) => [n.id, { x: i * 300, y: 40 }])),
  });
}

async function exportText(env: Env, definitionId: string): Promise<string> {
  const definition = (await env.revisionStore.getDefinition(definitionId))!;
  const built = await env.exporter.buildPipelineExport("proj-a", definition, new Date("2026-01-02T03:04:05Z"));
  if (!built.ok) throw new Error(built.message);
  return env.exporter.serializePipelineExport(built.file);
}

describe("exporting a pipeline", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("holds the steps and what they point at, never the project, trust, schedule or runs", async () => {
    const env = await freshEnv();
    env.projectStore.setActiveProjectId("proj-a");
    addDatasetAsset(env, "proj-a", "ds-iris", "iris.csv");
    const draft = await draftIn(env, [readNode("ds-iris"), splitNode, codeNode], [{ from: "read", to: "split" }]);
    await env.revisionStore.setTrigger(draft.id, { kind: "interval", everyMinutes: 5, enabled: true, nextDueAt: 1 });

    const text = await exportText(env, draft.id);
    const file = JSON.parse(text);

    expect(file).toMatchObject({ format: "dlway-pipeline", formatVersion: 1, contents: "definition-only", exportedAt: "2026-01-02T03:04:05.000Z" });
    expect(file.pipeline).toMatchObject({ name: "Iris flow", showing: "draft" });
    expect(file.nodes.map((n: { id: string }) => n.id)).toEqual(["read", "split", "code"]);
    expect(file.edges).toEqual([{ kind: "data", sourceNodeId: "read", sourcePort: "output", targetNodeId: "split", targetPort: "primary" }]);
    expect(file.layout.split).toEqual({ x: 300, y: 40 });

    expect(text).not.toContain("proj-a"); // the source project is nowhere in the file
    expect(text).not.toContain("codeHash"); // nor the trust given to code
    expect(text).not.toContain("nextDueAt"); // nor a schedule
    expect(text).toContain("return rows;"); // the code itself is part of the definition

    expect(file.references).toEqual([{ step: "read", field: "datasetId", assetId: "ds-iris", assetType: "dataSource", name: "iris.csv" }]);
    expect(file.notice).toContain("Definition only");
  });

  it("leaves out the database connection a step reads (it is one account's), keeping its name and the table", async () => {
    const env = await freshEnv();
    env.projectStore.setActiveProjectId("proj-a");
    const dbNode: PipelineNode = {
      id: "db",
      operationId: "data.refreshDatabase",
      operationVersion: 1,
      config: { projectId: "proj-a", connectionId: "8b1f6c52-secret-connection-id", connectionName: "Shop warehouse", table: { engine: "postgres", kind: "table", schema: "public", name: "orders" }, maxRows: 5000 },
      inputs: [],
      outputs: [],
    };
    const draft = await draftIn(env, [dbNode]);
    const text = await exportText(env, draft.id);
    expect(text).not.toContain("8b1f6c52-secret-connection-id");
    expect(text).not.toContain("connectionId");
    const step = JSON.parse(text).nodes[0].config;
    expect(step).toMatchObject({ connectionName: "Shop warehouse", table: { engine: "postgres", name: "orders" }, maxRows: 5000 });
    expect(JSON.parse(text).notice).toContain("database connections are not exported");

    // the same scrub applies to the folder mirror, and nothing else loses its settings
    expect(env.exporter.scrubConfig(dbNode.config, "data.refreshDatabase")).not.toHaveProperty("connectionId");
    expect(env.exporter.scrubConfig(dbNode.config, "data.refreshDatabase")).not.toHaveProperty("projectId");
    expect(env.exporter.scrubConfig({ connectionId: "keep-me", projectId: "p" }, "ml.splitDataset")).toEqual({ connectionId: "keep-me" });
    expect(env.exporter.scrubConfig({ connectionId: "keep-me" })).toEqual({ connectionId: "keep-me" });
  });

  it("is deterministic: the same pipeline always produces the same text, with keys in a fixed order", async () => {
    const env = await freshEnv();
    env.projectStore.setActiveProjectId("proj-a");
    const draft = await draftIn(env, [splitNode]);
    const a = await exportText(env, draft.id);
    const b = await exportText(env, draft.id);
    expect(a).toBe(b);
    expect(a.endsWith("\n")).toBe(true);
    const keys = Object.keys(JSON.parse(a));
    expect(keys).toEqual([...keys].sort());
  });

  it("says which version it holds, and flags unpublished changes", async () => {
    const env = await freshEnv();
    env.projectStore.setActiveProjectId("proj-a");
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-a", name: "P", nodes: [splitNode], edges: [], requiredCapabilities: [] });
    await env.revisionStore.saveDraft({ projectId: "proj-a", definitionId: revision.definitionId, name: "P", nodes: [splitNode], edges: [], layout: {} });
    let file = JSON.parse(await exportText(env, revision.definitionId));
    expect(file.pipeline.hasUnpublishedChanges).toBeUndefined();

    await env.revisionStore.saveDraft({ projectId: "proj-a", definitionId: revision.definitionId, name: "P", nodes: [splitNode, { ...splitNode, id: "split2" }], edges: [], layout: {} });
    file = JSON.parse(await exportText(env, revision.definitionId));
    expect(file.pipeline.hasUnpublishedChanges).toBe(true);
  });

  it("exports the published revision when there is no draft", async () => {
    const env = await freshEnv();
    env.projectStore.setActiveProjectId("proj-a");
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-a", name: "Only published", nodes: [splitNode], edges: [], requiredCapabilities: [] });
    const file = JSON.parse(await exportText(env, revision.definitionId));
    expect(file.pipeline).toMatchObject({ showing: "published", publishedRevision: 1 });
    expect(file.layout).toEqual({});
  });

  it("refuses to export a pipeline with nothing saved", async () => {
    const env = await freshEnv();
    const empty = { id: "d", projectId: "proj-a", name: "Empty", schemaVersion: 1, draft: null, createdAt: 0, updatedAt: 0, archived: false };
    const built = await env.exporter.buildPipelineExport("proj-a", empty);
    expect(built.ok).toBe(false);
  });

  it("names the download after the pipeline", async () => {
    const env = await freshEnv();
    expect(env.exporter.exportFileName("Iris: fit & apply!")).toBe("iris-fit-apply.dlway-pipeline.json");
    expect(env.exporter.exportFileName("???")).toBe("pipeline.dlway-pipeline.json");
  });
});

describe("importing a pipeline", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  async function exported(env: Env): Promise<string> {
    env.projectStore.setActiveProjectId("proj-a");
    addDatasetAsset(env, "proj-a", "ds-iris", "iris.csv");
    const draft = await draftIn(env, [readNode("ds-iris"), splitNode], [{ from: "read", to: "split" }]);
    return exportText(env, draft.id);
  }

  it("creates a new draft in the open project, pointed at that project, unpublished, unscheduled", async () => {
    const env = await freshEnv();
    const text = await exported(env);
    env.projectStore.setActiveProjectId("proj-b");

    const result = await env.importer.importPipelineDefinition("proj-b", text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { definition, stepCount } = result.report;
    expect(stepCount).toBe(2);
    expect(definition.projectId).toBe("proj-b");
    expect(definition.name).toBe("Iris flow");
    expect(definition.publishedRevisionId).toBeUndefined();
    expect(definition.trigger).toBeUndefined();
    expect(definition.draft!.nodes.map((n) => n.id)).toEqual(["read", "split"]);
    expect(definition.draft!.nodes.every((n) => (n.config as { projectId: string }).projectId === "proj-b")).toBe(true);
    expect(definition.draft!.edges).toHaveLength(1);
    expect(definition.draft!.layout.split).toEqual({ x: 300, y: 40 });
    expect(await env.revisionStore.listDefinitionsByProject("proj-b")).toHaveLength(1);
    expect(await env.revisionStore.listDefinitionsByProject("proj-a")).toHaveLength(1); // the original is untouched
  });

  it("lists what the new project doesn't have, by name, instead of guessing", async () => {
    const env = await freshEnv();
    const text = await exported(env);
    const result = await env.importer.importPipelineDefinition("proj-b", text);
    if (!result.ok) throw new Error(result.message);
    expect(result.report.missing).toEqual([{ step: "read", field: "datasetId", name: "iris.csv", assetType: "dataSource" }]);
    expect(result.report.notes.some((n) => n.startsWith("error:"))).toBe(true); // the step can't run until it's pointed at a dataset
  });

  it("reports nothing missing when the same assets exist", async () => {
    const env = await freshEnv();
    const text = await exported(env);
    env.projectStore.setActiveProjectId("proj-b"); // a project exists once it is opened
    addDatasetAsset(env, "proj-b", "ds-iris", "iris.csv");
    const result = await env.importer.importPipelineDefinition("proj-b", text);
    if (!result.ok) throw new Error(result.message);
    expect(result.report.missing).toEqual([]);
  });

  it("keeps names unique: a second import of the same file is marked as imported", async () => {
    const env = await freshEnv();
    const text = await exported(env);
    const names: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await env.importer.importPipelineDefinition("proj-a", text);
      if (!r.ok) throw new Error(r.message);
      names.push(r.report.definition.name);
    }
    expect(names).toEqual(["Iris flow (imported)", "Iris flow (imported 2)", "Iris flow (imported 3)"]);
  });

  it("never imports trust or a schedule, code has to be reviewed and trusted here", async () => {
    const env = await freshEnv();
    env.projectStore.setActiveProjectId("proj-a");
    const draft = await draftIn(env, [codeNode]);
    const file = JSON.parse(await exportText(env, draft.id));
    // A hand-edited file that claims trust and a project of its own.
    file.nodes[0].config.trust = { codeHash: "forged", trustedAt: 1 };
    file.nodes[0].config.projectId = "somewhere-else";
    file.trigger = { kind: "interval", everyMinutes: 1, enabled: true };

    const result = await env.importer.importPipelineDefinition("proj-b", JSON.stringify(file));
    if (!result.ok) throw new Error(result.message);
    const config = result.report.definition.draft!.nodes[0].config as Record<string, unknown>;
    expect(config).not.toHaveProperty("trust");
    expect(config.projectId).toBe("proj-b");
    expect(config.code).toBe("return rows;");
    expect(result.report.codeSteps).toEqual(["code"]);
    expect(result.report.definition.trigger).toBeUndefined();
  });

  it("warns about a step made for another version of an operation", async () => {
    const env = await freshEnv();
    const text = await exported(env);
    const file = JSON.parse(text);
    file.nodes.find((n: { id: string }) => n.id === "split").operationVersion = 99;
    const result = await env.importer.importPipelineDefinition("proj-a", JSON.stringify(file));
    if (!result.ok) throw new Error(result.message);
    expect(result.report.notes.some((n) => n.includes("version 99"))).toBe(true);
  });

  describe("refuses, and writes nothing, when the file can't be trusted", () => {
    async function refused(env: Env, text: string, contains: string) {
      const before = (await env.revisionStore.listDefinitionsByProject("proj-b")).length;
      const result = await env.importer.importPipelineDefinition("proj-b", text);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toContain(contains);
      expect(await env.revisionStore.listDefinitionsByProject("proj-b")).toHaveLength(before);
    }

    it("not JSON", async () => refused(await freshEnv(), "hello {", "isn't valid JSON"));

    it("some other JSON", async () => refused(await freshEnv(), JSON.stringify({ format: "something-else" }), "isn't a DLWAY pipeline file"));

    it("a newer format", async () => {
      const env = await freshEnv();
      const file = JSON.parse(await exported(env));
      file.formatVersion = 2;
      await refused(env, JSON.stringify(file), "newer version of DLWAY");
    });

    it("too large", async () => {
      const env = await freshEnv();
      await refused(env, "x".repeat(env.importer.MAX_IMPORT_BYTES + 1), "larger than");
    });

    it("a step this DLWAY doesn't have", async () => {
      const env = await freshEnv();
      const file = JSON.parse(await exported(env));
      file.nodes[1].operationId = "future.magic";
      await refused(env, JSON.stringify(file), "future.magic");
    });

    it("duplicate step ids", async () => {
      const env = await freshEnv();
      const file = JSON.parse(await exported(env));
      file.nodes[1].id = "read";
      await refused(env, JSON.stringify(file), 'share the id "read"');
    });

    it("a connection to a step that isn't there", async () => {
      const env = await freshEnv();
      const file = JSON.parse(await exported(env));
      file.edges[0].targetNodeId = "ghost";
      await refused(env, JSON.stringify(file), "ghost");
    });

    it("a malformed step id or missing parts", async () => {
      const env = await freshEnv();
      const file = JSON.parse(await exported(env));
      file.nodes[0].id = "../etc/passwd";
      await refused(env, JSON.stringify(file), "isn't a readable pipeline file");
      const noNodes = JSON.parse(await exported(env));
      noNodes.nodes = [];
      await refused(env, JSON.stringify(noNodes), "isn't a readable pipeline file");
    });

    it("settings with a prototype-changing key", async () => {
      const env = await freshEnv();
      const text = (await exported(env)).replace('"trainFraction"', '"__proto__": {"polluted": true}, "trainFraction"');
      await refused(env, text, "__proto__");
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });
  });
});

describe("parameters in a pipeline file", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  const seed = { name: "seed", type: "number" as const, default: 42, integer: true, min: 0 };
  const mode = { name: "mode", type: "enum" as const, default: "random", options: ["random", "stratified"] };

  async function withParameters(env: Env) {
    env.projectStore.setActiveProjectId("proj-a");
    const bound: PipelineNode = { ...splitNode, parameterBindings: { randomSeed: "seed", trainFraction: "seed" } };
    const draft = await env.revisionStore.saveDraft({ projectId: "proj-a", name: "Tunable", nodes: [bound], edges: [], parameters: [seed, mode], layout: {} });
    return { draft, text: await exportText(env, draft.id) };
  }

  it("travel with the file: the definitions and which settings take them", async () => {
    const env = await freshEnv();
    const { text } = await withParameters(env);
    const file = JSON.parse(text);
    expect(file.parameters.map((p: { name: string }) => p.name)).toEqual(["mode", "seed"]);
    expect(file.nodes[0].parameterBindings).toEqual({ randomSeed: "seed", trainFraction: "seed" });

    const result = await env.importer.importPipelineDefinition("proj-b", text);
    if (!result.ok) throw new Error(result.message);
    const draft = result.report.definition.draft!;
    expect(draft.parameters!.map((p) => p.name)).toEqual(["mode", "seed"]);
    expect(draft.nodes[0].parameterBindings).toEqual({ randomSeed: "seed", trainFraction: "seed" });
  });

  it("are an empty list when the pipeline has none, and a step without bindings has no such key", async () => {
    const env = await freshEnv();
    env.projectStore.setActiveProjectId("proj-a");
    const draft = await draftIn(env, [splitNode]);
    const file = JSON.parse(await exportText(env, draft.id));
    expect(file.parameters).toEqual([]);
    expect(file.nodes[0]).not.toHaveProperty("parameterBindings");
  });

  it("are refused when their definitions are wrong", async () => {
    const env = await freshEnv();
    const { text } = await withParameters(env);
    const file = JSON.parse(text);
    file.parameters[1].default = 1.5; // "seed" is a whole-number parameter
    const result = await env.importer.importPipelineDefinition("proj-b", JSON.stringify(file));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("parameters aren't valid");
    expect(await env.revisionStore.listDefinitionsByProject("proj-b")).toHaveLength(0);
  });

  it("flag a step bound to a parameter the file doesn't define", async () => {
    const env = await freshEnv();
    const { text } = await withParameters(env);
    const file = JSON.parse(text);
    file.parameters = [mode];
    const result = await env.importer.importPipelineDefinition("proj-b", JSON.stringify(file));
    if (!result.ok) throw new Error(result.message);
    expect(result.report.notes.some((n) => n.includes('the parameter "seed", which this pipeline doesn\'t have'))).toBe(true);
  });
});

describe("a step's time limit in a pipeline file", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  async function limited(env: Env) {
    env.projectStore.setActiveProjectId("proj-a");
    const train: PipelineNode = { id: "eval", operationId: "ml.evaluateModel", operationVersion: 1, config: { projectId: "proj-a", partition: "test" }, timeoutMs: 90_000, inputs: [], outputs: [] };
    const draft = await env.revisionStore.saveDraft({ projectId: "proj-a", name: "Limited", nodes: [train], edges: [], layout: {} });
    return exportText(env, draft.id);
  }

  it("travels with the file, for a step that can be interrupted", async () => {
    const env = await freshEnv();
    const text = await limited(env);
    expect(JSON.parse(text).nodes[0].timeoutMs).toBe(90_000);
    const result = await env.importer.importPipelineDefinition("proj-b", text);
    if (!result.ok) throw new Error(result.message);
    expect(result.report.definition.draft!.nodes[0].timeoutMs).toBe(90_000);
    expect(result.report.notes.some((n) => n.includes("time limit"))).toBe(false);
  });

  it("is refused when it isn't a sensible number, and flagged on a step that can't be interrupted", async () => {
    const env = await freshEnv();
    const file = JSON.parse(await limited(env));
    file.nodes[0].timeoutMs = 0;
    const refused = await env.importer.importPipelineDefinition("proj-b", JSON.stringify(file));
    expect(refused.ok).toBe(false);

    const onSplit = JSON.parse(await limited(env));
    onSplit.nodes[0].operationId = "ml.splitDataset"; // a data step: it can't be interrupted
    const flagged = await env.importer.importPipelineDefinition("proj-b", JSON.stringify(onSplit));
    if (!flagged.ok) throw new Error(flagged.message);
    expect(flagged.report.notes.some((n) => n.includes("can't be interrupted, so it can't have a time limit"))).toBe(true);
  });
});

describe("a step's retry setting in a pipeline file", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  async function withRetries(env: Env, retryPolicy: { maxAttempts: number; baseDelayMs?: number }) {
    env.projectStore.setActiveProjectId("proj-a");
    const step: PipelineNode = { id: "eval", operationId: "ml.evaluateModel", operationVersion: 1, config: { projectId: "proj-a", partition: "test" }, retryPolicy, inputs: [], outputs: [] };
    const draft = await env.revisionStore.saveDraft({ projectId: "proj-a", name: "Retrying", nodes: [step], edges: [], layout: {} });
    return exportText(env, draft.id);
  }

  it("travels with the file", async () => {
    const env = await freshEnv();
    const text = await withRetries(env, { maxAttempts: 4, baseDelayMs: 500 });
    expect(JSON.parse(text).nodes[0].retryPolicy).toEqual({ maxAttempts: 4, baseDelayMs: 500 });
    const result = await env.importer.importPipelineDefinition("proj-b", text);
    if (!result.ok) throw new Error(result.message);
    expect(result.report.definition.draft!.nodes[0].retryPolicy).toEqual({ maxAttempts: 4, baseDelayMs: 500 });
    expect(result.report.notes.some((n) => n.includes("retry"))).toBe(false);
  });

  it("is refused when it isn't sensible, and flagged on a step that is never retried", async () => {
    const env = await freshEnv();
    const file = JSON.parse(await withRetries(env, { maxAttempts: 2 }));
    file.nodes[0].retryPolicy = { maxAttempts: 9 };
    expect((await env.importer.importPipelineDefinition("proj-b", JSON.stringify(file))).ok).toBe(false);

    const onSplit = JSON.parse(await withRetries(env, { maxAttempts: 2 }));
    onSplit.nodes[0].operationId = "ml.splitDataset"; // a data step: nothing to retry
    const flagged = await env.importer.importPipelineDefinition("proj-b", JSON.stringify(onSplit));
    if (!flagged.ok) throw new Error(flagged.message);
    expect(flagged.report.notes.some((n) => n.includes("is never retried, so it can't have a retry setting"))).toBe(true);
  });
});
