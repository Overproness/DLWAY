import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import type { AgentPlan, AgentRun } from "@/lib/ai/agent/types";
const state = vi.hoisted(() => ({ projectId: "recovery-project" }));
vi.mock("@/lib/project-store", async () => {
  const actual = await vi.importActual<typeof import("@/lib/project-store")>("@/lib/project-store");
  return { ...actual, getActiveProjectId: () => state.projectId, getProjectLockState: () => "leader", subscribeProjectLock: () => () => {} };
});
beforeEach(() => { vi.resetModules(); globalThis.indexedDB = new IDBFactory(); installLocalStorageShim(); installOpfsShim(); });
afterEach(() => { vi.unstubAllGlobals(); uninstallOpfsShim(); uninstallLocalStorageShim(); });
async function fixture() {
  const project = await import("@/lib/project-store"); await project.initProjectStore(); project.setActiveProjectId(state.projectId); project.loadProject(state.projectId);
  const { effectivePolicy, policyLayerSchema, restrictionsSchema, agentControlsSchema } = await import("@/lib/ai/policy");
  const policy = effectivePolicy(policyLayerSchema.parse({}), null, restrictionsSchema.parse({}), agentControlsSchema.parse({}));
  (await import("@/lib/ai/policy-state")).publishAiPolicy(policy);
  (await import("@/lib/account-store")).useAccountStore.setState({ getValidToken: async () => "fixture" });
  const store = await import("@/lib/ai/agent/store"), run = await store.createAgentRun(state.projectId, "Create a note", []);
  const plan: AgentPlan = { version: 1, title: "Write note", summary: "", assumptions: [], limitations: [], deliverables: ["Note"], steps: [{ id: "note", title: "Write note", capability: "files.write", inputJson: JSON.stringify({ path: "notes/result.md", content: "Agent result", expectedContent: null }), dependsOn: [] }] };
  run.plan = plan; run.status = "awaiting_approval"; run.steps = { note: { id: "note", status: "pending", attempts: 0 } };
  run.planHash = await (await import("@/lib/ai/agent/validation")).agentHash({ projectId: run.projectId, plan, inputRevisions: {} }); await store.saveAgentRun(run);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => String(url).includes("/ai/settings") ? Response.json({ policy }) : init?.method === "POST" ? Response.json({ id: "grant", expiresAt: Date.now() + 60000 }) : Response.json({ planHash: run.planHash })));
  const runtime = await import("@/lib/ai/agent/runtime"); return { project, policy, run, store, runtime };
}
it("restores only agent-owned file revisions and preserves later user edits", async () => {
  const { run, runtime, store, project } = await fixture(); await runtime.approveAgentRun(run.id); await runtime.executeAgentRun(run.id);
  const finished = (await store.getAgentRun(run.id))!; expect(finished.status).toBe("completed"); expect(finished.steps.note.checkpoint?.files).toHaveLength(1);
  const files = await import("@/lib/ai/agent/files"); expect(files.currentProjectFiles(run.projectId)["notes/result.md"]).toBe("Agent result");
  const { undoAgentRun } = await import("@/lib/ai/agent/rollback"); await undoAgentRun(run.id);
  expect(files.currentProjectFiles(run.projectId)["notes/result.md"]).toBeUndefined(); expect(project.getProjectAssets(run.projectId)).toHaveLength(0);
  const second = await fixture(); await second.runtime.approveAgentRun(second.run.id); await second.runtime.executeAgentRun(second.run.id);
  const { writeAgentFile } = files;
  await writeAgentFile({ projectId: second.run.projectId, runId: "manual", stepId: "edit", idempotencyKey: "manual-edit", policy: second.policy, signal: new AbortController().signal, progress() {}, recordJob: async () => {} }, "notes/result.md", "User edit", "Agent result");
  const notes = await undoAgentRun(second.run.id); expect(notes.some(note => note.includes("Kept edited file"))).toBe(true); expect(files.currentProjectFiles(second.run.projectId)["notes/result.md"]).toBe("User edit");
}, 30000);
it("recovers a stored terminal execution receipt without enqueueing the operation twice", async () => {
  const { run, runtime, store } = await fixture();
  const { openStudioDb } = await import("@/lib/idb/schema"), { put } = await import("@/lib/idb/db");
  run.status = "running"; run.steps.note = { id: "note", status: "running", attempts: 1, jobId: "studio-agent:existing", cancellable: false };
  await store.saveAgentRun(run);
  await put(await openStudioDb(), "jobs", { id: "studio-agent:existing", projectId: run.projectId, kind: "pipelineStep", state: "done", resultRefs: { executeResult: { ok: true, outputs: { report: { kind: "ValidationReport", projectId: run.projectId, assetId: "validation", label: "Actual validation" } }, diagnostics: [], note: "Actual completed receipt" } } });
  const jobs = (await import("@/lib/jobs/jobStore")).useJobStore;
  const enqueue = vi.spyOn(jobs.getState(), "enqueue"); await runtime.recoverAgentRuns(run.projectId);
  const recovered = (await store.getAgentRun(run.id))!; expect(recovered.status).toBe("interrupted"); expect(recovered.steps.note.status).toBe("completed"); expect(recovered.steps.note.result?.summary).toBe("Actual completed receipt"); expect(enqueue).not.toHaveBeenCalled();
}, 30000);
it("pins input revisions and rejects stale tab writes and changed approvals", async () => {
  const { run, runtime, store, project } = await fixture();
  const input = project.upsertAsset({ id: "input", type: "dataSource", module: "dataHub", status: "ready", name: "Input", metadata: { revision: 1 } }, run.projectId)!;
  const validation = await import("@/lib/ai/agent/validation"); run.inputRevisions = await validation.projectInputRevisions(run.projectId, [input.id]);
  run.planHash = await validation.agentHash({ projectId: run.projectId, plan: run.plan, inputRevisions: run.inputRevisions }); await store.saveAgentRun(run);
  project.upsertAsset({ ...input, metadata: { revision: 2 } }, run.projectId);
  await expect(runtime.approveAgentRun(run.id)).rejects.toThrow(/INPUT_CONFLICT/);
  const owner = await (await import("@/lib/pipelines/runtime/ownership")).getRunOwnerToken(run.projectId); if (!owner.ok) throw new Error("Expected ownership");
  const { put } = await import("@/lib/idb/db"), { openStudioDb } = await import("@/lib/idb/schema");
  const stale: AgentRun = { ...run, fencingToken: owner.token }; await store.saveAgentRun(stale);
  await put(await openStudioDb(), "kv", { key: `pipelineFencing:${run.projectId}`, projectId: run.projectId, value: owner.token + 1 });
  await expect(store.saveAgentRun(stale)).rejects.toThrow(/previous tab/);
}, 30000);
it("requires new approval after changing the shared provider model", async () => {
  const { run, runtime, store } = await fixture();
  const files = await import("@/lib/ai/agent/files"), before = structuredClone(files.currentProjectFiles(run.projectId));
  await runtime.approveAgentRun(run.id);
  const account = await import("@/lib/account-store"); account.saveAISettings({ ...account.getAISettings(), model: "different-model" });
  await runtime.executeAgentRun(run.id);
  const paused = await store.getAgentRun(run.id);
  expect(paused?.status).toBe("paused"); expect(paused?.error).toMatch(/provider connection or model changed/);
  expect(files.currentProjectFiles(run.projectId)).toEqual(before);
}, 30000);
