import { getActiveProjectId, getProjectLockState } from "@/lib/project-store";
import { getRunOwnerToken, subscribeLeadershipLoss } from "@/lib/pipelines/runtime/ownership";
import { openStudioDb } from "@/lib/idb/schema";
import { get, put, txDone } from "@/lib/idb/db";
import { getAISettings, useAccountStore } from "@/lib/account-store";
import { aiOffReason } from "../switches";
import { getAiPolicySnapshot, trackAiRequest } from "../policy-state";
import { refreshAiPolicy } from "../policy-client";
import { authenticatedPost } from "../http-client";
import { loadStudioCapabilities, getStudioCapability, capabilityOffReason, assertCapabilityDestination } from "./catalog";
import { agentHash, assertInputsUnchanged, parseStepInput, resolveStepInput, validateAgentPlan } from "./validation";
import { appendAgentEvent, getAgentRun, listAgentRuns, saveAgentRun } from "./store";
import { agentTaskIntent, claimAgentTask, hasAgentTask, releaseAgentTask, stopAgentTask } from "./tasks";
import type { AgentRun, AgentStep, CapabilityResult, StudioCapability } from "./types";
import type { ExecuteResult } from "@/lib/pipelines/types";
import { captureStepCheckpoint, finishStepCheckpoint } from "./rollback";
import { checkLocalGrant, localGrant, LOCAL_GRANT_PREFIX, offlineAgentTarget } from "./offlineAgent";
import { assertGrantScope } from "./grant-policy";

async function connectionFingerprint() {
  // With Offline AI on the connection is the model on this computer: a different one means reviewing the plan again.
  const local = offlineAgentTarget(getAiPolicySnapshot());
  if (local) return agentHash({ offline: true, origin: local.origin, model: local.model });
  const settings = getAISettings();
  return agentHash({ provider: settings.provider, model: settings.model, baseUrl: settings.baseUrl ?? "" });
}

export async function approveAgentRun(runId: string, explicitEffects = false): Promise<AgentRun> {
  const run = await getAgentRun(runId);
  if (!run?.plan || !run.planHash || run.status === "running") throw new Error("No reviewable plan is available.");
  await loadStudioCapabilities();
  const policy = await refreshAiPolicy();
  const destinations = validateAgentPlan(run.plan, policy, run.projectId);
  await assertInputsUnchanged(run);
  const hash = await agentHash({ plan: run.plan, inputRevisions: run.inputRevisions, projectId: run.projectId });
  if (hash !== run.planHash) throw new Error("The reviewed plan changed. Review it again before approving.");
  const capabilities = [...new Set(run.plan.steps.map(step => step.capability))];
  const sensitive = capabilities.filter(id => { const capability = getStudioCapability(id)!; return capability.effects === "external" || capability.effects === "code"; });
  if (sensitive.length && !explicitEffects) throw new Error("Explicitly approve the external writes or code execution shown in this plan.");
  let grant: { id: string; expiresAt: number; message?: string };
  if (offlineAgentTarget(policy)) {
    // Kept in this browser, after the same checks of scope the server makes.
    assertGrantScope(policy, run.projectId, capabilities, destinations);
    grant = localGrant();
  } else {
    const response = await authenticatedPost("/api/studio/ai/agent/approvals", { projectId: run.projectId, planHash: hash, capabilities, destinations });
    grant = await response.json(); if (!response.ok) throw new Error(grant.message ?? "Approval could not be saved.");
  }
  run.approval = { id: grant.id, planHash: hash, policyVersion: policy.policyVersion, connectionHash: await connectionFingerprint(), approvedAt: Date.now(), expiresAt: grant.expiresAt, capabilities, destinations };
  const owner = await getRunOwnerToken(run.projectId); if (!owner.ok) throw new Error("Open this project's owning tab before approving execution.");
  run.fencingToken = owner.token;
  await put(await openStudioDb(), "agentApprovals", { id: run.id, projectId: run.projectId, approval: run.approval });
  run.status = "paused"; run.error = undefined; await saveAgentRun(run);
  await appendAgentEvent(run.id, run.projectId, "approved", "The displayed workflow and its limits were approved.");
  return run;
}
async function assertGrant(run: AgentRun) {
  const approval = run.approval;
  if (!approval || approval.revoked || approval.planHash !== run.planHash || approval.expiresAt <= Date.now()) throw new Error("Execution approval is missing or expired. Review and approve the plan.");
  // An approval made with Offline AI on says why it no longer holds once the switch is off, before the connection (which then differs too) is compared.
  const local = checkLocalGrant(approval.id, getAiPolicySnapshot());
  if (!approval.connectionHash || approval.connectionHash !== await connectionFingerprint()) throw new Error("The AI provider connection or model changed. Review and approve the workflow again.");
  if (local) return;
  const token = await useAccountStore.getState().getValidToken();
  const response = await fetch(`/api/studio/ai/agent/approvals?id=${encodeURIComponent(approval.id)}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  if (!response.ok || (await response.json()).planHash !== run.planHash) throw new Error("Execution approval expired or the policy changed. Review the plan again.");
}
async function assertOwner(run: AgentRun) {
  if (getActiveProjectId() !== run.projectId || getProjectLockState() !== "leader") throw new Error("The workflow paused because its project or tab ownership changed.");
  const fence = await get<{ value: number }>(await openStudioDb(), "kv", `pipelineFencing:${run.projectId}`);
  if (fence?.value !== run.fencingToken) throw new Error("The workflow lost execution ownership.");
  const reason = aiOffReason("globalAgent", run.projectId); if (reason) throw new Error(reason);
}
async function saveStep(run: AgentRun, stepId: string) {
  const db = await openStudioDb(), tx = db.transaction(["agentRuns", "agentSteps", "kv"], "readwrite"), done = txDone(tx);
  const request = tx.objectStore("kv").get(`pipelineFencing:${run.projectId}`);
  request.onsuccess = () => {
    if (request.result?.value !== run.fencingToken) { tx.abort(); return; }
    run.updatedAt = Date.now(); tx.objectStore("agentRuns").put(structuredClone(run)); tx.objectStore("agentSteps").put({ ...structuredClone(run.steps[stepId]), runId: run.id });
  };
  await done;
  // Publish through the same subscription as other run updates.
  await saveAgentRun(run);
}
async function performStep(run: AgentRun, step: AgentStep, capability: StudioCapability, signal: AbortSignal) {
  const state = run.steps[step.id];
  const policy = getAiPolicySnapshot()!;
  await assertOwner(run); await assertInputsUnchanged(run);
  const reason = capabilityOffReason(capability, policy, run.projectId); if (reason) throw new Error(reason);
  const resolved = resolveStepInput(parseStepInput(step), run) as Record<string, unknown>;
  if (step.capability.startsWith("operation.")) resolved.config = { ...(resolved.config as object), projectId: run.projectId };
  const input = capability.inputSchema.parse(resolved) as Record<string, unknown>;
  const destinations = assertCapabilityDestination(capability, input, policy);
  if (destinations.some(destination => !run.approval?.destinations.includes(destination))) throw new Error("This step needs a destination outside its approved grant. Review an expanded plan.");
  state.status = "running"; state.startedAt = Date.now(); state.attempts++;
  if (capability.effects !== "read") await captureStepCheckpoint(run, state, capability.domain === "visuals" || capability.id === "research.publish");
  await saveStep(run, step.id);
  await appendAgentEvent(run.id, run.projectId, "step.started", step.title, step.id);
  const featureController = new AbortController();
  const untrackFeature = capability.feature ? trackAiRequest(capability.feature, featureController, run.projectId) : () => {};
  signal = AbortSignal.any([signal, featureController.signal]);
  try {
    signal.throwIfAborted();
    const result = await capability.execute(input, {
      projectId: run.projectId, runId: run.id, stepId: step.id, idempotencyKey: `${run.id}:${step.id}:${state.attempts}`, policy, signal,
      progress: message => { void appendAgentEvent(run.id, run.projectId, "step.progress", message, step.id); },
      recordJob: async (jobId, cancellable) => { await assertOwner(run); state.jobId = jobId; state.cancellable = cancellable; await saveStep(run, step.id); },
      recordFileChange: async (path, before, after) => {
        await assertOwner(run); state.checkpoint ??= { before: [] };
        (state.checkpoint.files ??= []).push({ path, before, afterHash: await agentHash(after) }); await saveStep(run, step.id);
      },
    });
    const { flushPendingJobWrites } = await import("@/lib/jobs/persist"); await flushPendingJobWrites();
    await assertOwner(run);
    // Even a non-cancellable job that finishes after Stop retains its truthful completion receipt.
    state.result = result; state.status = "completed"; state.error = undefined; state.endedAt = Date.now();
    run.writtenRevisions = { ...run.writtenRevisions, ...result.writtenRevisions };
    for (const artifact of result.artifacts ?? []) if (!run.artifacts.some(item => item.assetId === artifact.assetId && item.path === artifact.path && item.versionId === artifact.versionId)) run.artifacts.push(artifact);
    await saveStep(run, step.id);
    const { confirmStepAssets } = await import("@/lib/pipelines/assets/commitProvenance");
    confirmStepAssets(run.projectId, run.id, step.id);
    const { getAsset, recordLineage } = await import("@/lib/project-store");
    const inputIds = new Set<string>();
    const collectInputs = (value: unknown) => { if (typeof value === "string" && getAsset(value, run.projectId)) inputIds.add(value); else if (Array.isArray(value)) value.forEach(collectInputs); else if (value && typeof value === "object") Object.values(value).forEach(collectInputs); };
    collectInputs(input);
    for (const artifact of result.artifacts ?? []) if (artifact.assetId && getAsset(artifact.assetId, run.projectId)) recordLineage([...inputIds].filter(id => id !== artifact.assetId), artifact.assetId, run.projectId);
    await finishStepCheckpoint(run, state); await saveStep(run, step.id);
    await appendAgentEvent(run.id, run.projectId, "step.completed", result.summary, step.id);
  } catch (error) {
    state.status = signal.aborted && state.jobId && !state.cancellable ? "needs_reconciliation" : "failed";
    state.error = error instanceof Error ? error.message : "Step failed."; state.endedAt = Date.now();
    state.transient = !signal.aborted && (error as { transient?: boolean })?.transient === true;
    await saveStep(run, step.id);
    const { markStepAssetsUnconfirmed } = await import("@/lib/pipelines/assets/commitProvenance");
    markStepAssetsUnconfirmed(run.projectId, run.id, step.id);
    await appendAgentEvent(run.id, run.projectId, "step.failed", state.error, step.id);
  } finally { untrackFeature(); }
}
export async function executeAgentRun(runId: string): Promise<void> {
  const run = await getAgentRun(runId); if (!run?.plan) throw new Error("No saved workflow.");
  const controller = claimAgentTask(run.projectId, run.id);
  const untrack = trackAiRequest("globalAgent", controller, run.projectId);
  let unsubscribe = () => {};
  try {
    await loadStudioCapabilities();
    const policy = await refreshAiPolicy();
    if (run.approval?.policyVersion !== policy.policyVersion) throw new Error("AI policy or settings changed. Review the plan again.");
    validateAgentPlan(run.plan, policy, run.projectId); await assertInputsUnchanged(run); await assertGrant(run);
    const owner = await getRunOwnerToken(run.projectId); if (!owner.ok) throw new Error("Open this project in its owning tab before running the workflow.");
    run.fencingToken = owner.token;
    unsubscribe = subscribeLeadershipLoss(run.projectId, () => controller.abort(new DOMException("Execution ownership changed.", "AbortError")));
    run.status = "running"; run.error = undefined; await saveAgentRun(run);
    while (true) {
      controller.signal.throwIfAborted(); await assertOwner(run); await assertGrant(run);
      const pending = run.plan.steps.filter(step => run.steps[step.id].status === "pending");
      if (!pending.length) break;
      for (const step of pending) if (step.dependsOn.some(id => ["failed", "blocked", "needs_reconciliation"].includes(run.steps[id].status))) run.steps[step.id].status = "blocked";
      const ready = pending.filter(step => run.steps[step.id].status === "pending" && step.dependsOn.every(id => run.steps[id].status === "completed"));
      if (!ready.length) break;
      // Only independent local reads run together. Writes and heavy engines remain serialized.
      const first = getStudioCapability(ready[0].capability)!;
      const batch = first.effects === "read" && first.network === "none" ? ready.filter(step => { const capability = getStudioCapability(step.capability)!; return capability.effects === "read" && capability.network === "none"; }).slice(0, 2) : ready.slice(0, 1);
      await Promise.all(batch.map(step => performStep(run, step, getStudioCapability(step.capability)!, controller.signal)));
      for (const step of batch) {
        const state = run.steps[step.id], capability = getStudioCapability(step.capability)!;
        if (state.status === "failed" && state.transient && capability.retryable && state.attempts <= policy.controls.repairAttempts) {
          state.status = "pending";
          await appendAgentEvent(run.id, run.projectId, "step.retry", "Retrying the same approved operation after a confirmed transient failure.", step.id);
        }
      }
      await saveAgentRun(run);
    }
    const states = Object.values(run.steps);
    run.status = states.every(step => step.status === "completed") ? "completed" : states.some(step => step.status === "completed") ? "partially_completed" : "failed";
    await saveAgentRun(run);
    await appendAgentEvent(run.id, run.projectId, "run.finished", run.status === "completed" ? "Every planned step completed with an execution receipt." : "The workflow stopped with incomplete steps. Completed artifacts are preserved.");
  } catch (error) {
    run.status = controller.signal.aborted ? agentTaskIntent(run.projectId) ?? "interrupted" : "paused";
    run.error = error instanceof Error ? error.message : "Workflow interrupted.";
    if (run.status === "cancelled") await revokeApproval(run);
    try { await saveAgentRun(run); } catch { /* The new owner reconciles the durable run; stale tabs must not overwrite it. */ }
  } finally { unsubscribe(); untrack(); releaseAgentTask(run.projectId, run.id); }
}
export async function pauseAgentRun(runId: string, cancel = false) {
  const run = await getAgentRun(runId); if (!run) return;
  if (hasAgentTask(run.projectId)) { stopAgentTask(run.projectId, cancel ? "cancelled" : "paused"); return; }
  run.status = cancel ? "cancelled" : "paused";
  if (cancel) await revokeApproval(run);
  await saveAgentRun(run);
}
async function revokeApproval(run: AgentRun) {
  if (!run.approval) return;
  run.approval.revoked = true;
  // An approval kept in this browser has nothing on the server to revoke.
  if (run.approval.id.startsWith(LOCAL_GRANT_PREFIX)) return;
  const token = await useAccountStore.getState().getValidToken();
  await fetch(`/api/studio/ai/agent/approvals?id=${encodeURIComponent(run.approval.id)}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
}
export async function retryFailedAgentSteps(runId: string) {
  const run = await getAgentRun(runId); if (!run?.plan) return;
  for (const step of Object.values(run.steps)) {
    if (step.status === "needs_reconciliation") throw new Error("A previous operation needs reconciliation. Inspect its Job Centre or pipeline record before retrying.");
    if (step.status === "failed" && step.jobId && !step.cancellable) throw new Error("A non-cancellable operation failed without a confirmed safe retry. Inspect its outputs before creating a new plan.");
    if (["failed", "blocked"].includes(step.status)) { step.status = "pending"; step.error = undefined; }
  }
  await saveAgentRun(run); await executeAgentRun(runId);
}
export async function recoverAgentRuns(projectId: string) {
  if (hasAgentTask(projectId)) return;
  const owner = await getRunOwnerToken(projectId); if (!owner.ok) return;
  const { useJobStore } = await import("@/lib/jobs/jobStore");
  for (const run of await listAgentRuns(projectId)) {
    if (!["running", "planning"].includes(run.status) && !Object.values(run.steps).some(step => step.status === "needs_reconciliation")) continue;
    run.fencingToken = owner.token;
    if (["running", "planning"].includes(run.status)) { run.status = "interrupted"; run.error = "The app was interrupted. Review completed work before resuming."; }
    for (const step of Object.values(run.steps)) if (["running", "needs_reconciliation"].includes(step.status)) {
      if (step.jobId?.startsWith("research:")) {
        const repository = await import("@/lib/research/repository");
        let research = (await repository.listRuns(projectId)).find(item => item.id === step.jobId!.slice("research:".length));
        if (research && research.runtime.startsWith("native-") && research.status !== "completed" && (await import("@/lib/runtime/remoteRuntimeStore")).useRemoteRuntimeStore.getState().status === "ready") {
          const generation = (await repository.listGenerations(projectId)).find(item => item.id === research!.generationId);
          if (generation) try { const spec = await repository.getSpec(generation.specId); research = await (await import("@/lib/research/execution/native")).runNative(generation, spec, research.mode, new AbortController().signal, () => {}, research, true); } catch { /* Keep the unknown receipt; no training or write is repeated. */ }
        }
        if (research?.status === "completed") {
          step.result = { outputs: { runId: research.id, metrics: research.metrics, mode: research.mode }, summary: "Recovered the existing Research experiment's measured results.", artifacts: [{ label: `${research.mode} experiment results`, assetId: research.generationId, module: "research" }] };
          step.status = "completed"; run.artifacts.push(...step.result.artifacts!); await finishStepCheckpoint(run, step);
        } else { step.status = "needs_reconciliation"; step.error = "Research execution is uncertain. Reconnect its original runtime and reconcile; a new experiment was not started."; }
        continue;
      }
      if (step.jobId?.startsWith("pipeline:")) {
        const pipeline = await (await import("@/lib/pipelines/runs/store")).getRun(step.jobId.slice("pipeline:".length));
        if (pipeline && ["succeeded", "succeeded_with_warnings"].includes(pipeline.status)) {
          step.result = { outputs: { runId: pipeline.id, references: pipeline.outputRefs }, summary: "Recovered the completed pipeline receipt.", artifacts: pipeline.outputRefs.map(ref => ({ label: ref.label ?? ref.kind, assetId: ref.assetId, path: ref.path, versionId: ref.versionId, module: ref.producedByOperationId?.split(".")[0] ?? "pipelines" })) };
          step.status = "completed"; run.artifacts.push(...(step.result.artifacts ?? [])); await finishStepCheckpoint(run, step); continue;
        }
        step.status = "needs_reconciliation"; step.error = `The existing pipeline is ${pipeline?.status ?? "unavailable"}. Inspect its run before resuming; it was not started again.`; continue;
      }
      const job = step.jobId ? useJobStore.getState().jobs[step.jobId] ?? await get<import("@/lib/jobs/types").Job>(await openStudioDb(), "jobs", step.jobId) : null;
      const receipt = job?.state === "done" ? job.resultRefs?.executeResult as ExecuteResult | undefined : null;
      if (receipt?.ok) {
        const result: CapabilityResult = { outputs: receipt.outputs, summary: receipt.note ?? "Recovered completed execution receipt.", artifacts: Object.values(receipt.outputs).map(ref => ({ label: ref.label ?? ref.kind, module: ref.producedByOperationId?.split(".")[0] ?? "pipelines", assetId: ref.assetId, versionId: ref.versionId, path: ref.path })) };
        step.result = result; step.status = "completed"; run.artifacts.push(...(result.artifacts ?? []));
        const { confirmStepAssets } = await import("@/lib/pipelines/assets/commitProvenance"); confirmStepAssets(projectId, run.id, step.id);
        await finishStepCheckpoint(run, step);
      } else { step.status = "needs_reconciliation"; step.error = "Completion is uncertain. Inspect the existing job or runtime before retrying; no duplicate execution was started."; }
    }
    await saveAgentRun(run);
  }
}
