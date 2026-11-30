// Process signals: which flows it accepts (one table, signal steps only, so cutting by session changes nothing), and its settings. The run itself needs a real engine: see
// __tests__/live/processSignals.live.test.ts.
import "fake-indexeddb/auto";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import type { Edge } from "@xyflow/react";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import type { PrepFlowNode } from "../../../lib/ml/preprocessing/graph/types";
import { serializeGraph } from "../../../lib/ml/preprocessing/graph/graphSerialization";
import { DEFAULT_MAX_SESSION_ROWS, processSignalsAdapter, signalFlowProblem } from "../../../lib/pipelines/adapters/processSignalsAdapter";
import * as projectStore from "../../../lib/project-store";

const PROJECT = "signals-project";

const source = (id: string, datasetId: string): PrepFlowNode => ({ id, type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId, datasetName: datasetId } });
const step = (id: string, transformId: string, params: Record<string, unknown> = {}): PrepFlowNode => ({ id, type: "default", position: { x: 200, y: 0 }, data: { kind: "step", transformId, params, enabled: true, status: "configured" } });
const edge = (a: string, b: string): Edge => ({ id: `${a}-${b}`, source: a, target: b });

function flow(name: string, nodes: PrepFlowNode[], edges: Edge[], outputNodeId: string) {
  return projectStore.upsertAsset({ type: "prepFlow", name, module: "prepFlow", status: "ready", metadata: { graph: { ...serializeGraph(nodes, edges), outputNodeId } } }, PROJECT)!;
}

beforeAll(async () => {
  installLocalStorageShim();
  await projectStore.initProjectStore();
  projectStore.ensureProject(PROJECT, PROJECT);
  projectStore.setActiveProjectId(PROJECT);
});
afterAll(() => uninstallLocalStorageShim());

describe("which flows can run a session at a time", () => {
  it("accepts one table and signal steps only", () => {
    const ok = flow("Filter", [source("src", "ds"), step("a", "signal-filter"), step("b", "signal-smooth")], [edge("src", "a"), edge("a", "b")], "b");
    expect(signalFlowProblem(PROJECT, ok.id)).toBeNull();
  });

  it("refuses a flow with a step that needs the whole table, naming it", () => {
    const bad = flow("Mixed", [source("src", "ds"), step("a", "signal-filter"), step("b", "filter-rows")], [edge("src", "a"), edge("a", "b")], "b");
    expect(signalFlowProblem(PROJECT, bad.id)).toMatch(/filter-rows/);
    expect(signalFlowProblem(PROJECT, bad.id)).toMatch(/Run PrepFlow/);
  });

  it("refuses a flow that reads two tables, or none, or does not exist, or was never saved with its graph", () => {
    const two = flow("Two", [source("s1", "a"), source("s2", "b"), step("a", "signal-filter")], [edge("s1", "a")], "a");
    expect(signalFlowProblem(PROJECT, two.id)).toMatch(/2 tables/);
    const none = flow("None", [step("a", "signal-filter")], [], "a");
    expect(signalFlowProblem(PROJECT, none.id)).toMatch(/no table/);
    expect(signalFlowProblem(PROJECT, "missing")).toMatch(/no saved graph/);
  });
});

describe("the step's settings", () => {
  it("validates them and says what is wrong", async () => {
    const ok = flow("Filter 2", [source("src", "ds"), step("a", "signal-filter")], [edge("src", "a")], "a");
    expect((await processSignalsAdapter.validate({ projectId: PROJECT, prepFlowAssetId: ok.id, maxSessionRows: DEFAULT_MAX_SESSION_ROWS })).ok).toBe(true);
    const noFlow = await processSignalsAdapter.validate({ projectId: PROJECT, prepFlowAssetId: "", maxSessionRows: DEFAULT_MAX_SESSION_ROWS });
    expect(noFlow.ok).toBe(false);
    expect(noFlow.issues[0].message).toMatch(/Choose the PrepFlow flow/);
    const tooSmall = await processSignalsAdapter.validate({ projectId: PROJECT, prepFlowAssetId: ok.id, maxSessionRows: 10 });
    expect(tooSmall.ok).toBe(false);
    const mixed = flow("Mixed 2", [source("src", "ds"), step("a", "join")], [edge("src", "a")], "a");
    const refused = await processSignalsAdapter.validate({ projectId: PROJECT, prepFlowAssetId: mixed.id, maxSessionRows: DEFAULT_MAX_SESSION_ROWS });
    expect(refused.ok).toBe(false);
    expect(refused.issues[0].message).toMatch(/whole table/);
  });

  it("has a required Dataset input and a Dataset output, and can be cancelled", () => {
    expect(processSignalsAdapter.inputPorts).toEqual([{ name: "data", kind: "Dataset", required: true }]);
    expect(processSignalsAdapter.outputPorts).toEqual([{ name: "output", kind: "Dataset", required: true }]);
    expect(processSignalsAdapter.capabilities.cancellation).toBe(true);
  });
});
