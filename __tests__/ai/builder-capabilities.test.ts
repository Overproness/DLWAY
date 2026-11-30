// The Studio Agent's two canvas capabilities: they read and edit the project's model design as the canvas's own command bar would, and refuse what it would refuse.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { DEFAULT_TRAINING } from "@/components/studio/builder/types";
import { TEMPLATES, instantiateTemplate } from "@/components/studio/builder/templates";
import type { CapabilityContext } from "@/lib/ai/agent/types";

async function setup() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("@/lib/project-store");
  await projectStore.initProjectStore();
  projectStore.ensureProject("p1", "One");
  projectStore.setActiveProjectId("p1");
  const designs = await import("@/lib/ml/modelDesigns");
  const graph = instantiateTemplate(TEMPLATES.find((t) => t.name.startsWith("Simple CNN"))!);
  const asset = designs.saveModelGraph("p1", null, { graph, training: { ...DEFAULT_TRAINING, modelName: "digits" }, gridSnap: true }, { activate: true })!;
  const { registerBuilderCapabilities } = await import("@/lib/ai/agent/builder-capabilities");
  const catalog = await import("@/lib/ai/agent/catalog");
  if (!catalog.getStudioCapability("builder.describe")) registerBuilderCapabilities();
  const context = { projectId: "p1", runId: "r", stepId: "s", idempotencyKey: "k", signal: new AbortController().signal, progress() {} } as unknown as CapabilityContext;
  const run = (id: string, input: Record<string, unknown>) => catalog.getStudioCapability(id)!.execute(input, context);
  return { projectStore, asset, run, catalog };
}

beforeEach(() => {
  installLocalStorageShim();
  installOpfsShim();
});
afterEach(() => {
  uninstallLocalStorageShim();
  uninstallOpfsShim();
});

describe("builder.describe", () => {
  it("is a read with no network use, in the modelBuilder domain, that the grant policy knows", async () => {
    const { catalog } = await setup();
    const policy = await import("@/lib/ai/agent/grant-policy");
    for (const id of ["builder.describe", "builder.explain", "builder.edit"]) {
      expect(policy.grantCapabilityDomain(id)).toBe("modelBuilder");
      expect(catalog.getStudioCapability(id)).toMatchObject({ domain: "modelBuilder", network: "none" });
    }
    expect(catalog.getStudioCapability("builder.describe")!.effects).toBe("read");
    expect(catalog.getStudioCapability("builder.edit")!.effects).toBe("artifact");
  });

  it("gives the design under its canvas names, with settings, shapes and problems", async () => {
    const { run, asset } = await setup();
    const result = await run("builder.describe", {});
    expect(result.outputs.assetId).toBe(asset.id);
    expect(result.summary).toMatch(/^Model “digits”: 10 layers\./);
    expect(result.summary).toMatch(/Conv2D 1 \(out_channels=32/);
    expect(result.summary).toMatch(/Dense 1 \(units=128/);
    expect(result.summary).toMatch(/Training: 10 epochs/);
  });

  it("says so when the project has no design", async () => {
    const { run, projectStore } = await setup();
    projectStore.ensureProject("empty", "Empty");
    const catalog = await import("@/lib/ai/agent/catalog");
    await expect(catalog.getStudioCapability("builder.describe")!.execute({}, { projectId: "empty" } as unknown as CapabilityContext)).rejects.toThrow(/no model design/);
    void run;
  });
});

describe("builder.explain", () => {
  it("answers from DLWAY's own checks, with their evidence, and says when it cannot", async () => {
    const { run, catalog } = await setup();
    expect(catalog.getStudioCapability("builder.explain")!.effects).toBe("read");
    const size = await run("builder.explain", { question: "why is my model slow?" });
    expect(size.outputs.answered).toBe(true);
    expect(size.summary).toMatch(/weights/);
    expect(size.summary).toMatch(/Dense 1/);
    const layer = await run("builder.explain", { question: "explain Dense 1" });
    expect(layer.summary).toMatch(/Dense 1 is a Dense layer/);
    const other = await run("builder.explain", { question: "write me a poem" });
    expect(other.outputs.answered).toBe(false);
  });
});

describe("builder.edit", () => {
  it("saves the edited design as the same asset, and names what it did in the canvas's words", async () => {
    const { run, asset, projectStore } = await setup();
    const result = await run("builder.edit", { commands: [{ op: "add", layer: "Dropout", fields: { p: 0.25 }, after: "Dense 1" }, { op: "training", epochs: 30 }] });
    expect(result.artifacts).toEqual([{ label: "digits", module: "modelBuilder", assetId: asset.id }]);
    expect(result.summary).toMatch(/Adds Dropout \d\./);
    expect(result.summary).toMatch(/Epochs: 10 → 30/);
    const saved = projectStore.getAsset(asset.id, "p1")!.metadata.graph as { nodes: { type: string; config: Record<string, unknown> }[]; training: { epochs: number } };
    expect(saved.nodes).toHaveLength(11);
    expect(saved.nodes.filter((n) => n.type === "dropout")).toHaveLength(2);
    expect(saved.training.epochs).toBe(30);
  });

  it("refuses a name that is not on the canvas, listing the names, and writes nothing", async () => {
    const { run, asset, projectStore } = await setup();
    const before = JSON.stringify(projectStore.getAsset(asset.id, "p1")!.metadata.graph);
    await expect(run("builder.edit", { commands: [{ op: "remove", layer: "Dense 9" }] })).rejects.toThrow(/there is no layer called “Dense 9”. The layers are Input, Conv2D 1/);
    expect(JSON.stringify(projectStore.getAsset(asset.id, "p1")!.metadata.graph)).toBe(before);
  });

  it("refuses an edit that would break the model, with the engine's message, and writes nothing", async () => {
    const { run, asset, projectStore } = await setup();
    const before = JSON.stringify(projectStore.getAsset(asset.id, "p1")!.metadata.graph);
    await expect(run("builder.edit", { commands: [{ op: "disconnect", from: "Flatten", to: "Dense 1" }] })).rejects.toThrow(/That would break the model/);
    expect(JSON.stringify(projectStore.getAsset(asset.id, "p1")!.metadata.graph)).toBe(before);
  });

  it("applies a list of edits together or not at all", async () => {
    const { run, asset, projectStore } = await setup();
    const before = JSON.stringify(projectStore.getAsset(asset.id, "p1")!.metadata.graph);
    await expect(run("builder.edit", { commands: [{ op: "set", layer: "Dense 1", fields: { units: 64 } }, { op: "remove", layer: "Nope" }] })).rejects.toThrow(/Nope/);
    expect(JSON.stringify(projectStore.getAsset(asset.id, "p1")!.metadata.graph)).toBe(before);
  });

  it("will not touch a design whose source code is authoritative", async () => {
    const { run, asset, projectStore } = await setup();
    const current = projectStore.getAsset(asset.id, "p1")!;
    projectStore.upsertAsset({ ...current, metadata: { ...current.metadata, researchAuthority: "code" } }, "p1");
    await expect(run("builder.edit", { commands: [{ op: "set", layer: "Dense 1", fields: { units: 64 } }] })).rejects.toThrow(/Research architecture/);
  });

  it("takes only the edits the schema allows (at most eight, each with an op)", async () => {
    const { catalog } = await setup();
    const schema = catalog.getStudioCapability("builder.edit")!.inputSchema;
    expect(schema.safeParse({ commands: [] }).success).toBe(false);
    expect(schema.safeParse({ commands: Array.from({ length: 9 }, () => ({ op: "remove", layer: "Flatten" })) }).success).toBe(false);
    expect(schema.safeParse({ commands: [{ op: "wobble" }] }).success).toBe(false);
    expect(schema.safeParse({ commands: [{ op: "remove", layer: "Flatten" }], extra: 1 }).success).toBe(false);
  });
});
