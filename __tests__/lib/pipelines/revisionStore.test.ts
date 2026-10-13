import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import type { PreprocessingPipeline } from "../../../lib/ml/preprocessing/types";
import type { PipelineNode } from "../../../lib/pipelines/types";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const recipeStore = await import("../../../lib/dataHub/transform/recipeStore");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  return { projectStore, recipeStore, revisionStore };
}

const emptyPipeline: PreprocessingPipeline = { id: "p1", name: "p1", steps: [], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 };

function node(id: string): PipelineNode {
  return { id, operationId: "op.a", operationVersion: 1, config: {}, inputs: [], outputs: [] };
}

describe("lib/pipelines/definitions/revisionStore.ts", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("publishRevision creates a new definition at revision 1 when definitionId is omitted", async () => {
    const { revisionStore } = await freshStores();
    const revision = await revisionStore.publishRevision({
      projectId: "proj-1",
      name: "My pipeline",
      nodes: [node("n1")],
      edges: [],
      requiredCapabilities: ["manualExecution"],
    });
    expect(revision.revisionNumber).toBe(1);
    expect(revision.projectId).toBe("proj-1");

    const definition = await revisionStore.getDefinition(revision.definitionId);
    expect(definition?.publishedRevisionId).toBe(revision.id);
    const loaded = await revisionStore.getRevision(revision.id);
    expect(loaded).toEqual(revision);
  });

  it("republishing under the same definitionId advances the revision number", async () => {
    const { revisionStore } = await freshStores();
    const first = await revisionStore.publishRevision({ projectId: "proj-1", name: "p", nodes: [node("n1")], edges: [], requiredCapabilities: [] });
    const second = await revisionStore.publishRevision({ projectId: "proj-1", definitionId: first.definitionId, name: "p", nodes: [node("n1"), node("n2")], edges: [], requiredCapabilities: [] });

    expect(second.definitionId).toBe(first.definitionId);
    expect(second.revisionNumber).toBe(2);
    expect(second.id).not.toBe(first.id);
    const definition = await revisionStore.getDefinition(first.definitionId);
    expect(definition?.publishedRevisionId).toBe(second.id);
  });

  it("contentHash is deterministic for identical nodes/edges/parameterSchema", async () => {
    const { revisionStore } = await freshStores();
    const a = await revisionStore.publishRevision({ projectId: "proj-1", name: "a", nodes: [node("n1")], edges: [], requiredCapabilities: [] });
    const b = await revisionStore.publishRevision({ projectId: "proj-1", name: "b", nodes: [node("n1")], edges: [], requiredCapabilities: [] });
    expect(a.contentHash).toBe(b.contentHash);
  });

  it("saveDraft creates a definition with no revision, and later saves update the same one", async () => {
    const { revisionStore } = await freshStores();
    const first = await revisionStore.saveDraft({ projectId: "proj-1", name: "Draft", nodes: [node("n1")], edges: [], layout: { n1: { x: 10, y: 20 } } });
    expect(first.publishedRevisionId).toBeUndefined();
    expect(first.draft?.layout).toEqual({ n1: { x: 10, y: 20 } });
    expect(revisionStore.definitionStatus(first)).toBe("draft");

    const second = await revisionStore.saveDraft({
      projectId: "proj-1",
      definitionId: first.id,
      name: "Renamed",
      nodes: [node("n1"), node("n2")],
      edges: [],
      layout: { n1: { x: 0, y: 0 }, n2: { x: 5, y: 5 } },
    });
    expect(second.id).toBe(first.id);
    expect(second.createdAt).toBe(first.createdAt);
    expect(second.name).toBe("Renamed");
    expect(second.draft?.nodes).toHaveLength(2);
    expect(await revisionStore.listDefinitionsByProject("proj-1")).toHaveLength(1);
  });

  it("saveDraft refuses a definition that belongs to another project", async () => {
    const { revisionStore } = await freshStores();
    const other = await revisionStore.saveDraft({ projectId: "proj-1", name: "p", nodes: [], edges: [], layout: {} });
    await expect(revisionStore.saveDraft({ projectId: "proj-2", definitionId: other.id, name: "p", nodes: [], edges: [], layout: {} })).rejects.toThrow(/different project/);
  });

  it("the draft hash ignores canvas positions and the order things were added", async () => {
    const { revisionStore } = await freshStores();
    const a = await revisionStore.saveDraft({ projectId: "proj-1", name: "a", nodes: [node("n1"), node("n2")], edges: [], layout: { n1: { x: 0, y: 0 } } });
    const b = await revisionStore.saveDraft({ projectId: "proj-1", name: "b", nodes: [node("n2"), node("n1")], edges: [], layout: { n1: { x: 99, y: 99 } } });
    expect(a.draft?.contentHash).toBe(b.draft?.contentHash);

    const changed = await revisionStore.saveDraft({ projectId: "proj-1", name: "c", nodes: [{ ...node("n1"), config: { x: 1 } }, node("n2")], edges: [], layout: {} });
    expect(changed.draft?.contentHash).not.toBe(a.draft?.contentHash);
  });

  it("publishing an unchanged pipeline reuses the published revision, whatever order its nodes are in", async () => {
    const { revisionStore } = await freshStores();
    const first = await revisionStore.publishRevision({ projectId: "proj-1", name: "p", nodes: [node("n1"), node("n2")], edges: [], requiredCapabilities: [] });
    const again = await revisionStore.publishRevision({
      projectId: "proj-1",
      definitionId: first.definitionId,
      name: "p (renamed)",
      nodes: [node("n2"), node("n1")],
      edges: [],
      requiredCapabilities: [],
    });

    expect(again.id).toBe(first.id);
    expect(again.revisionNumber).toBe(1);
    const definition = await revisionStore.getDefinition(first.definitionId);
    expect(definition?.name).toBe("p (renamed)");
    expect(definition?.publishedContentHash).toBe(first.contentHash);
  });

  it("definitionStatus tells a draft, a published pipeline and one with unpublished changes apart", async () => {
    const { revisionStore } = await freshStores();
    const draft = await revisionStore.saveDraft({ projectId: "proj-1", name: "p", nodes: [node("n1")], edges: [], layout: {} });
    expect(revisionStore.definitionStatus(draft)).toBe("draft");

    await revisionStore.publishRevision({ projectId: "proj-1", definitionId: draft.id, name: "p", nodes: [node("n1")], edges: [], requiredCapabilities: [] });
    const published = (await revisionStore.getDefinition(draft.id))!;
    expect(revisionStore.definitionStatus(published)).toBe("published");

    const edited = await revisionStore.saveDraft({ projectId: "proj-1", definitionId: draft.id, name: "p", nodes: [node("n1"), node("n2")], edges: [], layout: {} });
    expect(revisionStore.definitionStatus(edited)).toBe("unpublished-changes");

    // Saving the published content again (layout aside) is back to "published".
    const restored = await revisionStore.saveDraft({ projectId: "proj-1", definitionId: draft.id, name: "p", nodes: [node("n1")], edges: [], layout: { n1: { x: 3, y: 3 } } });
    expect(revisionStore.definitionStatus(restored)).toBe("published");
  });

  it("snapshots a transformRecipe binding's config at publish time into dependencySnapshots", async () => {
    const { projectStore, recipeStore, revisionStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const { assetId } = await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: "ds-1", baseVersionId: "v1", pipeline: emptyPipeline });

    const nodeWithBinding: PipelineNode = {
      ...node("n1"),
      binding: { projectId: "proj-1", assetId, policy: "latestAtAdmission", expectedType: "transformRecipe" },
    };
    const revision = await revisionStore.publishRevision({ projectId: "proj-1", name: "p", nodes: [nodeWithBinding], edges: [], requiredCapabilities: [] });

    expect(revision.dependencySnapshots.length).toBe(1);
    expect(revision.dependencySnapshots[0].originalAssetId).toBe(assetId);
  });
});

describe("description, tags and archiving", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  const draft = (extra: Record<string, unknown> = {}) => ({ projectId: "proj-1", name: "p", nodes: [node("n1")], edges: [], layout: {}, ...extra });

  it("keeps a description and tags with the draft, and leaves them alone when a later save doesn't mention them", async () => {
    const { revisionStore } = await freshStores();
    const created = await revisionStore.saveDraft(draft({ description: "  Nightly sales load  ", tags: ["sales", " Nightly "] }));
    expect(created).toMatchObject({ description: "Nightly sales load", tags: ["sales", "Nightly"] });

    const resaved = await revisionStore.saveDraft(draft({ definitionId: created.id, name: "renamed" }));
    expect(resaved).toMatchObject({ name: "renamed", description: "Nightly sales load", tags: ["sales", "Nightly"] });
    expect((await revisionStore.getDefinition(created.id))!.description).toBe("Nightly sales load");
  });

  it("clears them with an empty value, and changes them with a new one", async () => {
    const { revisionStore } = await freshStores();
    const created = await revisionStore.saveDraft(draft({ description: "a", tags: ["x"] }));
    const changed = await revisionStore.saveDraft(draft({ definitionId: created.id, description: "b", tags: ["y", "z"] }));
    expect(changed).toMatchObject({ description: "b", tags: ["y", "z"] });
    const cleared = await revisionStore.saveDraft(draft({ definitionId: created.id, description: "   ", tags: [] }));
    expect(cleared.description).toBeUndefined();
    expect(cleared.tags).toBeUndefined();
    expect("description" in cleared).toBe(false);
  });

  it("normalizes tags: trimmed, de-duplicated without regard to case, bounded in number and length", async () => {
    const { revisionStore } = await freshStores();
    expect(revisionStore.normalizeTags(["  a  b ", "A B", "", "  ", "c"])).toEqual(["a b", "c"]);
    expect(revisionStore.normalizeTags(undefined)).toBeUndefined();
    expect(revisionStore.normalizeTags([])).toBeUndefined();
    const many = Array.from({ length: 30 }, (_, i) => `tag${i}`);
    expect(revisionStore.normalizeTags(many)).toHaveLength(revisionStore.MAX_TAGS);
    expect(revisionStore.normalizeTags(["x".repeat(100)])![0]).toHaveLength(revisionStore.MAX_TAG_LENGTH);
    expect(revisionStore.normalizeDescription("y".repeat(900))).toHaveLength(revisionStore.MAX_DESCRIPTION_LENGTH);
    expect(revisionStore.normalizeDescription("   ")).toBeUndefined();
  });

  it("archives and unarchives without touching anything else. The draft, the schedule and the details stay", async () => {
    const { revisionStore } = await freshStores();
    const created = await revisionStore.saveDraft(draft({ description: "keep me", tags: ["t"] }));
    await revisionStore.setTrigger(created.id, { kind: "interval", everyMinutes: 30, enabled: true });
    const archived = await revisionStore.setArchived(created.id, true);
    expect(archived).toMatchObject({ archived: true, description: "keep me", tags: ["t"], trigger: { kind: "interval", everyMinutes: 30 } });
    expect(archived!.draft!.nodes).toHaveLength(1);
    expect((await revisionStore.listDefinitionsByProject("proj-1")).find((d) => d.id === created.id)!.archived).toBe(true);
    const back = await revisionStore.setArchived(created.id, false);
    expect(back!.archived).toBe(false);
    expect(back!.trigger).toBeDefined();
    expect(await revisionStore.setArchived("no-such-pipeline", true)).toBeUndefined();
  });

  it("announces archiving as a change, never as a deletion (the folder mirror deletes a pipeline's copy on disk for those)", async () => {
    const { revisionStore } = await freshStores();
    const events = await import("../../../lib/pipelines/events");
    const seen: string[] = [];
    const stop = events.subscribePipelineEvents((e) => seen.push(e.kind));
    const created = await revisionStore.saveDraft(draft());
    seen.length = 0;
    await revisionStore.setArchived(created.id, true);
    await revisionStore.setArchived(created.id, false);
    stop();
    expect(seen).toEqual(["draft", "draft"]);
  });
});
