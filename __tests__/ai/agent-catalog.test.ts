import { beforeAll, describe, expect, it } from "vitest";
import { loadStudioCapabilities, listStudioCapabilities, getStudioCapability, capabilityOffReason } from "@/lib/ai/agent/catalog";
import { agentControlsSchema, effectivePolicy, policyLayerSchema, restrictionsSchema } from "@/lib/ai/policy";
import { validateAgentPlan, resolveStepInput, agentHash } from "@/lib/ai/agent/validation";
import { agentPlanSchema, type AgentRun } from "@/lib/ai/agent/types";
import { boundAgentContext } from "@/lib/ai/agent/context";
import { grantCapabilityDomain, assertGrantScope } from "@/lib/ai/agent/grant-policy";
const policy = effectivePolicy(policyLayerSchema.parse({}), null, restrictionsSchema.parse({}), agentControlsSchema.parse({}));
beforeAll(() => loadStudioCapabilities());
describe("Studio capability contracts", () => {
  it("covers every registered pipeline adapter with a real validated execution capability", async () => {
    const { listOperationAdapters } = await import("@/lib/pipelines/adapters/registry");
    expect(listOperationAdapters().length).toBeGreaterThan(40);
    for (const operation of listOperationAdapters()) {
      const capability = getStudioCapability(`operation.${operation.operationId}`);
      expect(capability, operation.operationId).toBeDefined(); expect(capability?.inputSchema).toBeDefined(); expect(typeof capability?.execute).toBe("function");
    }
    expect(new Set(listStudioCapabilities().map(item => item.id)).size).toBe(listStudioCapabilities().length);
    for (const capability of listStudioCapabilities()) expect(grantCapabilityDomain(capability.id), capability.id).toBe(capability.domain);
    expect(() => assertGrantScope(policy, "project", ["settings.raiseBudget"], [])).toThrow(/Unknown/);
  });
  it("denies disabled Research and external/code tools in industry mode", () => {
    const off = { ...policy, restrictions: { ...policy.restrictions, off: ["research" as const] } };
    expect(capabilityOffReason(getStudioCapability("research.analyze")!, off)).toMatch(/Disabled/);
    expect(capabilityOffReason(getStudioCapability("files.write")!, off)).toBeNull();
    const industry = { ...policy, mode: "industry-self-hosted" as const };
    expect(capabilityOffReason(getStudioCapability("operation.code.runScript")!, industry)).toMatch(/isolated/);
    expect(capabilityOffReason(getStudioCapability("operation.ml.scoreEndpoint")!, industry)).toMatch(/External/);
  });
  it("rejects cyclic plans, unknown capabilities and undeclared result dependencies", () => {
    const plan = agentPlanSchema.parse({ version: 1, title: "Inspect", summary: "", assumptions: [], limitations: [], deliverables: [], steps: [{ id: "one", title: "Inspect", capability: "project.inventory", inputJson: "{}", dependsOn: [] }] });
    expect(validateAgentPlan(plan, policy, "p")).toEqual([]);
    expect(() => validateAgentPlan({ ...plan, steps: [{ ...plan.steps[0], dependsOn: ["one"] }] }, policy, "p")).toThrow(/cycle/);
    expect(() => validateAgentPlan({ ...plan, steps: [{ ...plan.steps[0], capability: "settings.raiseBudget" }] }, policy, "p")).toThrow(/Unsupported/);
    expect(() => validateAgentPlan({ ...plan, steps: [{ ...plan.steps[0], inputJson: '{"assetId":{"$step":"other","path":"assetId"}}' }] }, policy, "p")).toThrow(/depend/);
  });
  it("applies module restrictions inside reusable pipelines before any jobs are admitted", async () => {
    const { assertPipelinePolicy } = await import("@/lib/ai/agent/pipeline-capabilities");
    const restricted = { ...policy, controls: { ...policy.controls, disabledDomains: ["modelBuilder"] } };
    const revision = { projectId: "p", nodes: [{ id: "split", operationId: "ml.splitDataset", config: { projectId: "p" } }] };
    await expect(assertPipelinePolicy(revision as Parameters<typeof assertPipelinePolicy>[0], restricted)).rejects.toThrow(/disabled/);
  });
  it("resolves actual outputs, refusing incomplete steps and prototype traversal", () => {
    const run = { steps: { first: { status: "completed", result: { outputs: { dataset: { assetId: "dataset-one" } } } } } } as unknown as AgentRun;
    expect(resolveStepInput({ datasetId: { $step: "first", path: "dataset.assetId" } }, run)).toEqual({ datasetId: "dataset-one" });
    expect(() => resolveStepInput({ $step: "missing" }, run)).toThrow(/completed/);
    expect(() => resolveStepInput({ $step: "first", path: "__proto__" }, run)).toThrow(/Missing/);
  });
  it("binds approvals to stable content and never sends unbounded rows or credential fields", async () => {
    expect(await agentHash({ a: 1, b: 2 })).toBe(await agentHash({ b: 2, a: 1 })); expect(await agentHash({ a: 1 })).not.toBe(await agentHash({ a: 2 }));
    const context = JSON.parse(boundAgentContext({ rows: 1000, records: [{ secret: "x" }], apiKey: "never", nested: { authorization: "never", schema: "allowed" } }, policy.controls));
    expect(context).toEqual({ rows: 1000, nested: { schema: "allowed" } });
    expect(() => boundAgentContext({ text: "x".repeat(15000) }, policy.controls, 100)).toThrow(/size/);
  });
  it("keeps Transform and PrepFlow ownership separate", async () => {
    const { assertTransformSteps } = await import("@/lib/ai/agent/data-capabilities");
    const { getTransformsForSurface } = await import("@/lib/ml/preprocessing/surfaces");
    const transform = getTransformsForSurface("dataHub")[0], prep = getTransformsForSurface("prepflow")[0];
    await expect(assertTransformSteps([{ id: "t", transformId: transform.id, params: {}, enabled: true }], "prepflow")).rejects.toThrow(/does not belong/);
    await expect(assertTransformSteps([{ id: "p", transformId: prep.id, params: {}, enabled: true }], "dataHub")).rejects.toThrow(/does not belong/);
  });
});
