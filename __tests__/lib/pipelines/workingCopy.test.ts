// The definition view's two directions: the canvas as text, and edited text back onto the canvas.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import type { PipelineEdge, PipelineNode } from "../../../lib/pipelines/types";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  await import("../../../lib/pipelines/adapters/index");
  const workingCopy = await import("../../../lib/pipelines/portability/workingCopy");
  const codeSnapshot = await import("../../../lib/pipelines/code/codeSnapshot");
  return { projectStore, workingCopy, codeSnapshot };
}

const read: PipelineNode = { id: "read", operationId: "dataHub.readDataset", operationVersion: 1, config: { projectId: "proj-1", datasetId: "ds-1", policy: { policy: "latestReady" } }, inputs: [], outputs: [] };
const split: PipelineNode = { id: "split", operationId: "ml.splitDataset", operationVersion: 1, config: { projectId: "proj-1", trainFraction: 0.7, valFraction: 0.15, splitMode: "random", randomSeed: 42, output: { mode: "dedicated" } }, inputs: [], outputs: [] };
const wire: PipelineEdge = { sourceNodeId: "read", sourcePort: "output", targetNodeId: "split", targetPort: "data", kind: "data" };
const layout = { read: { x: 10, y: 20 }, split: { x: 300, y: 20 } };

const working = (nodes: PipelineNode[] = [read, split], edges: PipelineEdge[] = [wire]) => ({ name: "Iris flow", nodes, edges, parameters: [], layout });

describe("workingCopyText", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("is what Export writes: the steps, their settings and wires, with nothing of this project or trust in it", async () => {
    const { workingCopy } = await freshEnv();
    const text = await workingCopy.workingCopyText("proj-1", working());
    const file = JSON.parse(text);
    expect(file).toMatchObject({ format: "dlway-pipeline", pipeline: { name: "Iris flow" } });
    expect(file.nodes.map((n: { id: string }) => n.id)).toEqual(["read", "split"]);
    expect(file.nodes[0].config).toEqual({ datasetId: "ds-1", policy: { policy: "latestReady" } }); // no projectId
    expect(file.edges).toHaveLength(1);
    expect(file.layout).toEqual(layout);
    expect(text).not.toContain("proj-1");
  });
});

describe("applyDefinitionText", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("round-trips: the text of a working copy applies to the same steps and wires, pointed at this project", async () => {
    const { workingCopy } = await freshEnv();
    const text = await workingCopy.workingCopyText("proj-1", working());
    const applied = await workingCopy.applyDefinitionText("proj-1", text, working());
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.name).toBe("Iris flow");
    expect(applied.nodes.map((n) => [n.id, n.operationId, (n.config as { projectId: string }).projectId])).toEqual([["read", "dataHub.readDataset", "proj-1"], ["split", "ml.splitDataset", "proj-1"]]);
    expect(applied.edges).toEqual([wire]);
    expect(applied.layout).toEqual(layout);
  });

  it("applies an edit: a changed setting arrives on the step, and a step added in the text is there", async () => {
    const { workingCopy } = await freshEnv();
    const file = JSON.parse(await workingCopy.workingCopyText("proj-1", working()));
    file.nodes[1].config.randomSeed = 7;
    file.nodes.push({ id: "extra", operationId: "ml.splitDataset", operationVersion: 1, config: { trainFraction: 0.8, valFraction: 0.1, splitMode: "random", randomSeed: 1, output: { mode: "dedicated" } } });
    const applied = await workingCopy.applyDefinitionText("proj-1", JSON.stringify(file), working());
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect((applied.nodes.find((n) => n.id === "split")!.config as { randomSeed: number }).randomSeed).toBe(7);
    expect(applied.nodes.map((n) => n.id)).toEqual(["read", "split", "extra"]);
  });

  it("refuses text it cannot read safely, with the reason, and says nothing was applied", async () => {
    const { workingCopy } = await freshEnv();
    const apply = (text: string) => workingCopy.applyDefinitionText("proj-1", text, working());
    const expectRefused = async (text: string, reason: RegExp) => {
      const result = await apply(text);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toMatch(reason);
    };
    await expectRefused("{ not json", /JSON|valid/i);
    await expectRefused("{}", /.+/);
    const file = JSON.parse(await workingCopy.workingCopyText("proj-1", working()));
    await expectRefused(JSON.stringify({ ...file, nodes: [{ ...file.nodes[0], operationId: "made.up" }], edges: [] }), /made\.up/);
    await expectRefused(JSON.stringify({ ...file, nodes: [file.nodes[0], file.nodes[0]] }), /share the id/i);
    await expectRefused(JSON.stringify({ ...file, edges: [{ ...file.edges[0], targetNodeId: "ghost" }] }), /ghost/);
    await expectRefused(`{"format":"dlway-pipeline","formatVersion":1,"pipeline":{"name":"x"},"nodes":[{"id":"a","operationId":"dataHub.readDataset","operationVersion":1,"config":{"__proto__":{"x":1}}}],"edges":[]}`, /.+/);
  });

  it("reports what is wrong with the graph it was given, so it is found before it is saved", async () => {
    const { workingCopy } = await freshEnv();
    const file = JSON.parse(await workingCopy.workingCopyText("proj-1", working()));
    file.edges = []; // the split now has no input
    const applied = await workingCopy.applyDefinitionText("proj-1", JSON.stringify(file), working());
    expect(applied.ok).toBe(true);
    if (applied.ok) expect(applied.notes.join(" ")).toMatch(/error:.*(input|data)/i);
  });

  it("keeps a code step's trust when its code is unchanged, and the trust stops applying by itself when the code is edited", async () => {
    const { workingCopy, codeSnapshot } = await freshEnv();
    const content = { runtime: "javascript" as const, code: "return data;", files: {}, packages: [] };
    const trust = { codeHash: await codeSnapshot.codeContentHash(content), trustedAt: 1 };
    const code: PipelineNode = { id: "code", operationId: "code.runScript", operationVersion: 1, config: { projectId: "proj-1", runtime: "javascript", code: "return data;", source: { origin: "inline" }, params: {}, timeoutSec: 60, output: { mode: "dedicated" }, trust }, inputs: [], outputs: [] };
    const current = working([read, code], []);
    const file = JSON.parse(await workingCopy.workingCopyText("proj-1", current));
    expect(file.nodes.every((n: { config: object }) => !("trust" in n.config))).toBe(true); // never in the text

    const unchanged = await workingCopy.applyDefinitionText("proj-1", JSON.stringify(file), current);
    expect(unchanged.ok).toBe(true);
    if (!unchanged.ok) return;
    const kept = unchanged.nodes.find((n) => n.id === "code")!.config as { trust?: typeof trust; code: string };
    expect(kept.trust).toEqual(trust);
    expect(await codeSnapshot.isCodeTrusted({ ...content, code: kept.code }, kept.trust)).toBe(true);

    file.nodes[1].config.code = "return [];"; // edited in the text
    const edited = await workingCopy.applyDefinitionText("proj-1", JSON.stringify(file), current);
    if (!edited.ok) throw new Error(edited.message);
    const stale = edited.nodes.find((n) => n.id === "code")!.config as { trust?: typeof trust; code: string };
    expect(await codeSnapshot.isCodeTrusted({ ...content, code: stale.code }, stale.trust)).toBe(false);
  });

  it("gives no trust to a step that is new in the text, or one that changed what it is", async () => {
    const { workingCopy, codeSnapshot } = await freshEnv();
    const content = { runtime: "javascript" as const, code: "return data;", files: {}, packages: [] };
    const trust = { codeHash: await codeSnapshot.codeContentHash(content), trustedAt: 1 };
    const trusted: PipelineNode = { id: "code", operationId: "code.runScript", operationVersion: 1, config: { projectId: "proj-1", runtime: "javascript", code: "return data;", source: { origin: "inline" }, params: {}, timeoutSec: 60, output: { mode: "dedicated" }, trust }, inputs: [], outputs: [] };
    const file = JSON.parse(await workingCopy.workingCopyText("proj-1", working([read, trusted], [])));
    // the same text applied where there was no such step before: nothing carries over
    const fresh = await workingCopy.applyDefinitionText("proj-1", JSON.stringify(file), working([read], []));
    if (!fresh.ok) throw new Error(fresh.message);
    expect((fresh.nodes.find((n) => n.id === "code")!.config as { trust?: unknown }).trust).toBeUndefined();
    // a step whose id is now a different kind of step does not inherit it either
    const relabelled = await workingCopy.applyDefinitionText("proj-1", JSON.stringify(file), working([read, { ...split, id: "code" }], []));
    if (!relabelled.ok) throw new Error(relabelled.message);
    expect((relabelled.nodes.find((n) => n.id === "code")!.config as { trust?: unknown }).trust).toBeUndefined();
  });
});
