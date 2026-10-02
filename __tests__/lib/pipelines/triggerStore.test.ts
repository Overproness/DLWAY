import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import type { PipelineNode, PipelineTriggerConfig } from "../../../lib/pipelines/types";

async function freshStore() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  return import("../../../lib/pipelines/definitions/revisionStore");
}

function node(id: string): PipelineNode {
  return { id, operationId: "op.a", operationVersion: 1, config: {}, inputs: [], outputs: [] };
}

const hourly: PipelineTriggerConfig = { kind: "interval", everyMinutes: 60, enabled: true, nextDueAt: 5_000 };

describe("a pipeline's automatic-run trigger is stored on its definition", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("sets, reads back and clears a trigger", async () => {
    const store = await freshStore();
    const revision = await store.publishRevision({ projectId: "p", name: "n", nodes: [node("a")], edges: [], requiredCapabilities: [] });
    const set = await store.setTrigger(revision.definitionId, hourly);
    expect(set?.trigger).toEqual(hourly);
    expect((await store.getDefinition(revision.definitionId))?.trigger).toEqual(hourly);

    const cleared = await store.setTrigger(revision.definitionId, null);
    expect(cleared?.trigger).toBeUndefined();
    expect((await store.getDefinition(revision.definitionId))?.trigger).toBeUndefined();
  });

  it("returns undefined for a pipeline that does not exist", async () => {
    const store = await freshStore();
    expect(await store.setTrigger("nope", hourly)).toBeUndefined();
  });

  it("keeps the trigger when the draft is saved and when the pipeline is republished", async () => {
    const store = await freshStore();
    const revision = await store.publishRevision({ projectId: "p", name: "n", nodes: [node("a")], edges: [], requiredCapabilities: [] });
    await store.setTrigger(revision.definitionId, hourly);

    await store.saveDraft({ projectId: "p", definitionId: revision.definitionId, name: "n", nodes: [node("a"), node("b")], edges: [], layout: {} });
    expect((await store.getDefinition(revision.definitionId))?.trigger).toEqual(hourly);

    await store.publishRevision({ projectId: "p", definitionId: revision.definitionId, name: "n", nodes: [node("a"), node("b")], edges: [], requiredCapabilities: [] });
    expect((await store.getDefinition(revision.definitionId))?.trigger).toEqual(hourly);
  });

  it("does not give a copy of a scheduled pipeline its schedule", async () => {
    const store = await freshStore();
    const revision = await store.publishRevision({ projectId: "p", name: "n", nodes: [node("a")], edges: [], requiredCapabilities: [] });
    await store.setTrigger(revision.definitionId, hourly);
    const copy = await store.duplicateDefinition(revision.definitionId, "n copy");
    expect(copy).toBeDefined();
    expect(copy?.trigger).toBeUndefined();
  });

  it("onlyIf leaves the trigger alone when the stored one is no longer what the caller worked from", async () => {
    const store = await freshStore();
    const revision = await store.publishRevision({ projectId: "p", name: "n", nodes: [node("a")], edges: [], requiredCapabilities: [] });
    await store.setTrigger(revision.definitionId, hourly);
    // The user re-configures it to every 5 minutes while a scheduler pass is still working from "hourly".
    const changed: PipelineTriggerConfig = { kind: "interval", everyMinutes: 5, enabled: true, nextDueAt: 9_000 };
    await store.setTrigger(revision.definitionId, changed);

    const result = await store.setTrigger(
      revision.definitionId,
      { ...hourly, lastTriggeredAt: 1, lastMessage: "Started." },
      { onlyIf: (current) => current?.kind === "interval" && current.everyMinutes === 60 },
    );
    expect(result?.trigger).toEqual(changed);
    expect((await store.getDefinition(revision.definitionId))?.trigger).toEqual(changed);
  });

  it("serializes a background trigger update with a user's draft save so neither is lost", async () => {
    const store = await freshStore();
    const revision = await store.publishRevision({ projectId: "p", name: "n", nodes: [node("a")], edges: [], requiredCapabilities: [] });
    const id = revision.definitionId;

    // Fired together, as the scheduler's bookkeeping and the editor's Save can be.
    const results = await Promise.all([
      store.setTrigger(id, hourly),
      store.saveDraft({ projectId: "p", definitionId: id, name: "Renamed", nodes: [node("a"), node("b")], edges: [], layout: {} }),
      store.setTrigger(id, { ...hourly, lastTriggeredAt: 7, lastMessage: "Started." }),
    ]);
    expect(results).toHaveLength(3);

    const final = await store.getDefinition(id);
    expect(final?.name).toBe("Renamed");
    expect(final?.draft?.nodes.map((n) => n.id)).toEqual(["a", "b"]);
    expect(final?.trigger).toMatchObject({ kind: "interval", lastTriggeredAt: 7, lastMessage: "Started." });
  });
});
