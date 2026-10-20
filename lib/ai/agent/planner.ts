import { getAISettings } from "@/lib/account-store";
import { aiOffReason } from "../switches";
import { getAiPolicySnapshot, trackAiRequest } from "../policy-state";
import { initializeAiPolicy } from "../policy-client";
import { authenticatedPost } from "../http-client";
import { loadStudioCapabilities, describeCapabilities, getStudioCapability, capabilityOffReason } from "./catalog";
import { agentTurnSchema, type AgentRun, type CapabilityContext } from "./types";
import { appendAgentEvent, saveAgentRun } from "./store";
import { agentHash, parseStepInput, projectInputRevisions, validateAgentPlan } from "./validation";
import { boundAgentContext } from "./context";
import { claimAgentTask, releaseAgentTask } from "./tasks";
import { readAgentTurn } from "./stream";

export async function planAgentRun(run: AgentRun): Promise<AgentRun> {
  const controller = claimAgentTask(run.projectId, run.id);
  const untrack = trackAiRequest("globalAgent", controller, run.projectId);
  try {
    const policy = getAiPolicySnapshot() ?? await initializeAiPolicy();
    const off = aiOffReason("globalAgent", run.projectId); if (off) throw new Error(off);
    const settings = getAISettings();
    if (!settings.model || (!settings.apiKey && policy.mode === "normal")) throw new Error("Configure a provider and model in global AI settings.");
    if (settings.costTracking.dailyBudget !== null || settings.costTracking.monthlyBudget !== null) throw new Error("A currency ceiling is configured but pricing is unverified. Configure verified pricing or explicitly select token/request limits in AI settings before running.");
    await loadStudioCapabilities();
    run.status = "planning"; run.error = undefined;
    const before = await projectInputRevisions(run.projectId);
    const observations: unknown[] = [];
    if (policy.controls.memory) {
      const { listAgentRuns } = await import("./store");
      const previous = (await listAgentRuns(run.projectId)).filter(item => item.status === "completed" && item.id !== run.id).slice(0, 3);
      observations.push({ projectMemory: previous.map(item => ({ title: item.plan?.title, summary: item.plan?.summary, artifacts: item.artifacts })) });
    }
    const discoveryIds = new Set<string>();
    const connection = { provider: settings.provider, baseUrl: settings.baseUrl, model: settings.model, apiKey: settings.apiKey || "gateway-managed", maxTokens: Math.min(16000, Math.max(4096, settings.maxTokens)) };
    for (let turn = 0; turn < Math.min(30, policy.controls.maxRequests); turn++) {
      controller.signal.throwIfAborted();
      const disabled = aiOffReason("globalAgent", run.projectId); if (disabled) throw new Error(disabled);
      const context = boundAgentContext({ projectId: run.projectId, request: run.messages.slice(-12), attachedAssetIds: run.attachments, policy: { mode: policy.mode, controls: policy.controls, off: policy.off }, domains: [...new Set(describeCapabilities(policy).map(item => item.domain))], capabilities: describeCapabilities(policy).map(({ id, domain, title, effects, unavailableReason }) => ({ id, domain, title, effects, unavailableReason })), discoveryTool: { id: "studio.discover", input: { domain: "module name", ids: ["exact capability IDs whose schemas are needed"] } }, inventoryTool: { id: "project.inventory", input: {} }, observations }, policy.controls, 200 * 1024);
      const reserved = new TextEncoder().encode(context).byteLength + connection.maxTokens + 3000;
      if (run.usage.requests >= policy.controls.maxRequests || run.usage.tokens + reserved > policy.controls.maxTokens) throw new Error("The approved planning request/token limit was reached. Review the limits in AI settings.");
      run.usage.requests++; run.usage.tokens += reserved; await saveAgentRun(run);
      await appendAgentEvent(run.id, run.projectId, "planning", "Inspecting context and preparing a workflow.");
      const response = await authenticatedPost("/api/studio/ai/agent/turn", { connection, projectId: run.projectId, context }, controller.signal);
      const result = await readAgentTurn(response, message => { void appendAgentEvent(run.id, run.projectId, "planning", message); }) as { message?: string; data?: unknown; usage?: { inputTokens?: number; outputTokens?: number } };
      if (!response.ok) throw new Error(result.message ?? "Studio Agent could not generate a plan.");
      if (typeof result.usage?.inputTokens === "number" && typeof result.usage?.outputTokens === "number") run.usage.tokens += result.usage.inputTokens + result.usage.outputTokens - reserved;
      const answer = agentTurnSchema.parse(result.data);
      if (answer.kind === "discover") {
        if (!answer.discoveries.length) throw new Error("The provider requested discovery without any operations.");
        for (const step of answer.discoveries) {
          const capability = getStudioCapability(step.capability);
          if (!capability || capability.effects !== "read" || capability.network !== "none") throw new Error("Planning may only inspect local read-only capabilities.");
          const reason = capabilityOffReason(capability, policy, run.projectId); if (reason) throw new Error(reason);
          const input = capability.inputSchema.parse(parseStepInput(step)) as Record<string, unknown>;
          const context: CapabilityContext = { projectId: run.projectId, runId: run.id, stepId: step.id, idempotencyKey: `${run.id}:discover:${turn}:${step.id}`, policy, signal: controller.signal, progress: message => { void appendAgentEvent(run.id, run.projectId, "discovery", message); }, recordJob: async () => { throw new Error("Discovery cannot start jobs."); } };
          const observation = await capability.execute(input, context);
          for (const value of Object.values(input)) if (typeof value === "string" && before[value]) discoveryIds.add(value);
          observations.push({ capability: capability.id, input, result: observation.outputs });
          // Keep all observations JSON-valid; reject oversize rather than silently clip schemas.
          boundAgentContext(observations, policy.controls, 160 * 1024);
        }
        continue;
      }
      run.messages.push({ role: "assistant", text: answer.message, at: Date.now() });
      if (answer.kind === "plan") {
        if (!answer.plan) throw new Error("The provider did not supply an executable plan.");
        validateAgentPlan(answer.plan, policy, run.projectId);
        run.plan = answer.plan;
        // Pin every existing asset named by the approved plan, attachments or discovery.
        const serialized = JSON.stringify(answer.plan);
        const ids = Object.keys(before).filter(id => serialized.includes(id) || run.attachments.includes(id) || discoveryIds.has(id));
        run.inputRevisions = Object.fromEntries(ids.map(id => [id, before[id]]));
        run.planHash = await agentHash({ plan: run.plan, inputRevisions: run.inputRevisions, projectId: run.projectId });
        run.steps = Object.fromEntries(run.plan.steps.map(step => [step.id, { id: step.id, status: "pending", attempts: 0 }]));
        run.approval = undefined; run.status = "awaiting_approval";
        const { put } = await import("@/lib/idb/db"), { openStudioDb } = await import("@/lib/idb/schema");
        await put(await openStudioDb(), "agentPlans", { id: run.id, projectId: run.projectId, plan: run.plan, hash: run.planHash });
      } else {
        if (answer.questions.length) run.messages.push({ role: "assistant", text: answer.questions.map(question => `• ${question}`).join("\n"), at: Date.now() });
        run.status = "paused";
      }
      await saveAgentRun(run); return run;
    }
    throw new Error("Planning reached its discovery limit. Narrow the request or provide the missing details.");
  } catch (error) {
    run.status = controller.signal.aborted ? "interrupted" : "failed";
    run.error = error instanceof Error ? error.message : "Planning failed.";
    await saveAgentRun(run); return run;
  } finally { untrack(); releaseAgentTask(run.projectId, run.id); }
}
