import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { agentSqlEngine } from "../helpers/agentSqlEngine";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import type { AgentPlan, AgentStep } from "@/lib/ai/agent/types";
import type { TfjsWorkerLike } from "@/lib/runtime/tfjsClient";

let activeProject: string | null = null;
vi.mock("@/lib/project-store", async original => {
  const actual = await original<typeof import("@/lib/project-store")>();
  return { ...actual, getActiveProjectId: () => activeProject, getProjectLockState: () => "leader", subscribeProjectLock: () => () => {}, setActiveProjectId: (id: string | null) => { activeProject = id; actual.setActiveProjectId(id); } };
});
function scriptWorker(): TfjsWorkerLike {
  const worker = { onmessage: null, onerror: null, terminate() {}, postMessage(raw: unknown) {
    const message = raw as { id: string; code: string; payload: unknown };
    let metrics: unknown;
    new Function("dlway", "console", message.code)({ payload: message.payload, reportMetrics: (result: unknown) => { metrics = result; } }, { log() {}, warn() {}, error() {} });
    queueMicrotask(() => { worker.onmessage?.({ data: { id: message.id, type: "metrics", metrics } } as MessageEvent); worker.onmessage?.({ data: { id: message.id, type: "done" } } as MessageEvent); });
  } } as TfjsWorkerLike;
  queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } } as MessageEvent)); return worker;
}
beforeEach(() => { vi.resetModules(); globalThis.indexedDB = new IDBFactory(); installLocalStorageShim(); installOpfsShim(); });
afterEach(() => { vi.unstubAllGlobals(); uninstallOpfsShim(); uninstallLocalStorageShim(); });
const ref = (step: string, path: string) => ({ $step: step, path });
const step = (id: string, capability: string, input: unknown, dependsOn: string[] = []): AgentStep => ({ id, title: id, capability, inputJson: JSON.stringify(input), dependsOn });
it("executes an approved Q1 package headlessly, with full SQL metrics, train-only preprocessing, a real classical model, dashboard, report and reusable pipeline", async () => {
  const project = await import("@/lib/project-store"); await project.initProjectStore(); project.setActiveProjectId("agent-project");
  const { useDatasetStore } = await import("@/lib/dataHub/store/datasetStore"); await useDatasetStore.getState().load("agent-project");
  const dataset = await useDatasetStore.getState().addDataset({ name: "Sales", kind: "tabular", origin: "data_hub" });
  const rows = Array.from({ length: 1200 }, (_, index) => ["2026-02-15", index % 2 ? "East" : "West", index + 1, (index + 1) * 10]);
  rows.push(["2026-04-15", "East", 99999, 999990]);
  const csv = "order_date,region,units,revenue\n" + rows.map(row => row.join(",")).join("\n");
  const { putBlob } = await import("@/lib/dataHub/storage/opfs"); const blob = await putBlob("agent-project", new File([csv], "sales.csv"));
  const version = await useDatasetStore.getState().addVersion(dataset.id, { createdBy: "import", primaryAssetPath: "sales.csv", assets: [{ treeId: "", path: "sales.csv", parentPath: "", name: "sales.csv", nameLower: "sales.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: blob.hash, size: blob.size, contentType: "text/csv" }, addedAt: Date.now() }], stats: { fileCount: 1, totalBytes: blob.size, rowCount: rows.length, columnCount: 4 } });
  const { effectivePolicy, policyLayerSchema, restrictionsSchema, agentControlsSchema } = await import("@/lib/ai/policy");
  const policy = effectivePolicy(policyLayerSchema.parse({}), null, restrictionsSchema.parse({}), agentControlsSchema.parse({}));
  const { publishAiPolicy } = await import("@/lib/ai/policy-state"); publishAiPolicy(policy);
  const account = await import("@/lib/account-store"); account.useAccountStore.setState({ getValidToken: async () => "fixture-token" });
  account.saveAISettings({ ...account.defaultAISettings(), apiKey: "fixture-key", model: "fixture-model", provider: "openai-compatible", baseUrl: "https://fixture.invalid/v1" });
  const fixture = agentSqlEngine(); const handlers = await import("@/lib/jobs/handlers/pipelineStep"); handlers.setPipelineStepEngineFactoryForTests(async () => fixture.engine); handlers.setPipelineStepRuntimeServicesForTests({ tfjsWorkerFactory: scriptWorker });
  const runner = await import("@/lib/jobs/runner"); const stop = runner.startScheduler();
  const { getDefaultConfig } = await import("@/components/studio/builder/layerRegistry");
  const plan: AgentPlan = { version: 1, title: "Q1 sales", summary: "Q1 2026 sales and an explicitly requested revenue model.", assumptions: ["Calendar Q1 2026; revenue is the agreed prediction target."], limitations: [], deliverables: ["Dataset", "PrepFlow", "Model", "Dashboard", "Report", "Pipeline"], steps: [
    step("source", "operation.dataHub.readDataset", { config: { projectId: "agent-project", datasetId: dataset.id, policy: { policy: "pinned", versionId: version.id } }, inputs: {} }),
    step("quarter", "operation.data.runSql", { config: { projectId: "agent-project", sql: "SELECT * FROM data WHERE order_date >= '2026-01-01' AND order_date < '2026-04-01'" }, inputs: { data: ref("source", "output") } }, ["source"]),
    step("numeric", "operation.data.runSql", { config: { projectId: "agent-project", sql: "SELECT units,revenue FROM data" }, inputs: { data: ref("quarter", "output") } }, ["quarter"]),
    step("prep", "prepflow.save", { name: "Training preprocessing", datasetId: ref("numeric", "output.assetId"), targetColumns: ["revenue"], steps: [{ id: "scale", transformId: "z-score-standardization", params: { columns: ["units"], withMean: true, withStd: true }, enabled: true }] }, ["numeric"]),
    step("split", "operation.ml.splitDataset", { config: { projectId: "agent-project", trainFraction: 0.7, valFraction: 0.15, splitMode: "random", randomSeed: 42 }, inputs: { data: ref("numeric", "output") } }, ["numeric"]),
    step("fit", "operation.ml.fitPreprocessing", { config: { projectId: "agent-project", prepFlowAssetId: ref("prep", "assetId") }, inputs: { data: ref("split", "partitions") } }, ["prep", "split"]),
    step("design", "models.save", { name: "Revenue model", datasetId: ref("numeric", "output.assetId"), graph: { nodes: [{ id: "algo", type: "linear_regression", x: 0, y: 0, config: getDefaultConfig("linear_regression") }, { id: "out", type: "output", x: 0, y: 180, config: { targetColumn: "revenue", taskType: "regression" } }], connections: [{ id: "edge", fromNode: "algo", fromPort: 0, toNode: "out", toPort: 0 }] } }, ["numeric"]),
    step("train", "operation.ml.trainClassical", { config: { projectId: "agent-project", modelGraphAssetId: ref("design", "assetId"), evaluateOn: "test", seed: 42 }, inputs: { data: ref("fit", "output") } }, ["design", "fit"]),
    step("dashboard", "dashboard.addPage", { title: "Q1 sales", widgets: [{ title: "Revenue by region", chartType: "bar", datasetId: ref("quarter", "output.assetId"), dimensions: ["region"], measures: [{ column: "revenue", aggregation: "sum" }] }] }, ["quarter"]),
    step("report", "report.create", { title: "Q1 report", path: "reports/q1-2026.md", sections: [{ heading: "Revenue", text: "Q1 revenue was {{metric:revenue}} across {{metric:orders}} orders." }], metrics: [{ key: "revenue", label: "Revenue", datasetId: ref("quarter", "output.assetId"), versionId: ref("quarter", "output.versionId"), column: "revenue", aggregation: "sum" }, { key: "orders", label: "Orders", datasetId: ref("quarter", "output.assetId"), versionId: ref("quarter", "output.versionId"), column: "*", aggregation: "count" }], limitations: [] }, ["quarter"]),
    step("pipeline", "pipelines.save", { name: "Reusable Q1 preparation and modeling", nodes: [
      { id: "read", operationId: "dataHub.readDataset", config: { projectId: "agent-project", datasetId: dataset.id, policy: { policy: "pinned", versionId: version.id } } },
      { id: "q1", operationId: "data.runSql", config: { projectId: "agent-project", sql: "SELECT * FROM data WHERE order_date >= '2026-01-01' AND order_date < '2026-04-01'" } },
      { id: "numeric", operationId: "data.runSql", config: { projectId: "agent-project", sql: "SELECT units,revenue FROM data" } },
      { id: "split", operationId: "ml.splitDataset", config: { projectId: "agent-project", trainFraction: 0.7, valFraction: 0.15, splitMode: "random", randomSeed: 42 } },
      { id: "fit", operationId: "ml.fitPreprocessing", config: { projectId: "agent-project", prepFlowAssetId: ref("prep", "assetId") } },
      { id: "train", operationId: "ml.trainClassical", config: { projectId: "agent-project", modelGraphAssetId: ref("design", "assetId"), evaluateOn: "test", seed: 42 } },
    ], edges: [
      { sourceNodeId: "read", sourcePort: "output", targetNodeId: "q1", targetPort: "data", kind: "data" },
      { sourceNodeId: "q1", sourcePort: "output", targetNodeId: "numeric", targetPort: "data", kind: "data" },
      { sourceNodeId: "numeric", sourcePort: "output", targetNodeId: "split", targetPort: "data", kind: "data" },
      { sourceNodeId: "split", sourcePort: "partitions", targetNodeId: "fit", targetPort: "data", kind: "data" },
      { sourceNodeId: "fit", sourcePort: "output", targetNodeId: "train", targetPort: "data", kind: "data" },
    ] }, ["prep", "design"]),
    step("replay", "pipelines.execute", { definitionId: ref("pipeline", "definitionId"), expectedContentHash: ref("pipeline", "contentHash"), expectedScopeHash: ref("pipeline", "scopeHash"), destinations: [] }, ["pipeline"]),
  ] };
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(String(url));
    if (String(url).includes("/ai/settings")) return Response.json({ policy });
    if (String(url).includes("/agent/approvals")) return init?.method === "POST" ? Response.json({ id: "grant", expiresAt: Date.now() + 60000 }) : Response.json({ valid: true, planHash: (await (await import("@/lib/ai/agent/store")).getAgentRun(run.id))!.planHash });
    return Response.json({ data: { kind: "plan", message: "Review the proposed workflow.", questions: [], discoveries: [], plan }, usage: { inputTokens: 100, outputTokens: 200, costUsd: null } });
  }));
  const store = await import("@/lib/ai/agent/store"), { planAgentRun } = await import("@/lib/ai/agent/planner"), runtime = await import("@/lib/ai/agent/runtime");
  const run = await store.createAgentRun("agent-project", "Create Q1 2026 sales report and predict revenue from units.", [dataset.id]);
  try {
    await planAgentRun(run); const planned = (await store.getAgentRun(run.id))!; expect(planned.status, planned.error).toBe("awaiting_approval"); expect(calls.some(path => path.includes("/approvals"))).toBe(false);
    await runtime.approveAgentRun(run.id, true); await runtime.executeAgentRun(run.id);
    const finished = (await store.getAgentRun(run.id))!;
    expect(finished.status, JSON.stringify({ error: finished.error, steps: finished.steps }, null, 2)).toBe("completed");
    expect(finished.steps.report.result!.outputs.metrics).toEqual({ revenue: 7206000, orders: 1200 });
    expect(finished.steps.train.result!.outputs.model).toBeDefined();
    expect(project.getProjectAssets("agent-project").some(asset => asset.type === "modelArtifact")).toBe(true);
    expect((await import("@/lib/dashboard-store")).loadDashboardDocument("agent-project")!.pages[0].widgets).toHaveLength(1);
    expect((await import("@/lib/ai/agent/files")).currentProjectFiles("agent-project")["reports/q1-2026.md"]).toContain("7206000");
    const { listDefinitionsByProject } = await import("@/lib/pipelines/definitions/revisionStore"); const definitions = await listDefinitionsByProject("agent-project"); expect(definitions).toHaveLength(1); expect(definitions[0].trigger?.enabled).not.toBe(true);
    const replay = await (await import("@/lib/pipelines/runs/store")).getRun(String(finished.steps.replay.result!.outputs.runId));
    expect(replay?.status).toBe("succeeded"); expect(replay?.outputRefs.some(reference => reference.kind === "ModelArtifact")).toBe(true);
    expect(fixture.statements.some(sql => /sum\("revenue"\)/i.test(sql) && !/limit/i.test(sql))).toBe(true);
  } finally { stop(); fixture.dispose(); }
}, 60000);
