// A workflow approved with Offline AI on, resumed after the switch was turned off: it must say that, and ask for the plan to be approved again.
// It said "The AI provider connection or model changed" instead (found clicking the Studio Agent), because the connection was compared first.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import type { AgentPlan } from "@/lib/ai/agent/types";
import { LOCAL_MODEL_KEY, LOCAL_MODEL_NAME_KEY, OFFLINE_AI_KEY } from "@/lib/ai/offline";

const state = vi.hoisted(() => ({ projectId: "offline-resume-project" }));
vi.mock("@/lib/project-store", async () => {
  const actual = await vi.importActual<typeof import("@/lib/project-store")>("@/lib/project-store");
  return { ...actual, getActiveProjectId: () => state.projectId, getProjectLockState: () => "leader", subscribeProjectLock: () => () => {} };
});
beforeEach(() => { vi.resetModules(); globalThis.indexedDB = new IDBFactory(); installLocalStorageShim(); installOpfsShim(); });
afterEach(() => { vi.unstubAllGlobals(); uninstallOpfsShim(); uninstallLocalStorageShim(); });

it("says the plan was approved with Offline AI on, and does not run it", async () => {
  localStorage.setItem(OFFLINE_AI_KEY, "on");
  localStorage.setItem(LOCAL_MODEL_KEY, "http://127.0.0.1:11434");
  localStorage.setItem(LOCAL_MODEL_NAME_KEY, "qwen2.5:7b");
  const project = await import("@/lib/project-store"); await project.initProjectStore(); project.setActiveProjectId(state.projectId); project.loadProject(state.projectId);
  const { effectivePolicy, policyLayerSchema, restrictionsSchema, agentControlsSchema } = await import("@/lib/ai/policy");
  const policy = effectivePolicy(policyLayerSchema.parse({}), null, restrictionsSchema.parse({}), agentControlsSchema.parse({}));
  (await import("@/lib/ai/policy-state")).publishAiPolicy(policy);
  (await import("@/lib/account-store")).useAccountStore.setState({ getValidToken: async () => "fixture" });
  const store = await import("@/lib/ai/agent/store"), run = await store.createAgentRun(state.projectId, "Create a note", []);
  const plan: AgentPlan = { version: 1, title: "Write note", summary: "", assumptions: [], limitations: [], deliverables: ["Note"], steps: [{ id: "note", title: "Write note", capability: "files.write", inputJson: JSON.stringify({ path: "notes/result.md", content: "Agent result", expectedContent: null }), dependsOn: [] }] };
  run.plan = plan; run.status = "awaiting_approval"; run.steps = { note: { id: "note", status: "pending", attempts: 0 } };
  run.planHash = await (await import("@/lib/ai/agent/validation")).agentHash({ projectId: run.projectId, plan, inputRevisions: {} }); await store.saveAgentRun(run);
  const fetch = vi.fn(async (url: string) => (String(url).includes("/ai/settings") ? Response.json({ policy }) : Response.json({ message: "no server call expected" }, { status: 500 })));
  vi.stubGlobal("fetch", fetch);
  const runtime = await import("@/lib/ai/agent/runtime");

  const approved = await runtime.approveAgentRun(run.id);
  expect(approved.approval?.id).toMatch(/^local:/);
  localStorage.setItem(OFFLINE_AI_KEY, "off");
  await runtime.executeAgentRun(run.id);

  const after = (await store.getAgentRun(run.id))!;
  expect(after.error).toBe("This workflow was approved with Offline AI on. Review and approve it again.");
  expect(after.steps.note.status).toBe("pending");
  const files = await import("@/lib/ai/agent/files");
  expect(files.currentProjectFiles(run.projectId)["notes/result.md"]).toBeUndefined();
}, 30000);
