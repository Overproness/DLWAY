import { z } from "zod";
import type { ToolContext, ToolExecutionResult } from "../types";
import { errorResult, okResult, type ToolModule } from "./tool-module";

const exitPlanSchema = z.object({ plan: z.string().min(1) });

export const exitPlanTool: ToolModule = {
  definition: {
    name: "exit_plan",
    description:
      "Call this once you have a concrete, reviewable plan for the user to approve. You cannot edit files or run code until it's approved.",
    input_schema: {
      type: "object",
      properties: {
        plan: { type: "string", description: "Markdown plan: steps, files to be touched, open questions." },
      },
      required: ["plan"],
    },
  },
  // The agent loop special-cases "exit_plan" and calls resolveExitPlan()
  // directly instead of dispatching through the generic tool registry, since
  // it needs the tri-state approve/keep-planning/reject outcome to decide
  // whether to flip interactionMode back to "normal" — see agent-loop.ts.
  async execute(rawInput, ctx: ToolContext) {
    const parsed = exitPlanSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const { result } = await resolveExitPlan(parsed.data.plan, ctx);
    return result;
  },
};

export async function resolveExitPlan(
  plan: string,
  ctx: ToolContext,
): Promise<{ result: ToolExecutionResult; approved: boolean }> {
  const decision = await ctx.requestPermission({ tool: "exit_plan", summary: "Review plan", detail: { plan } });
  if (decision.allow) return { result: okResult(plan), approved: true };
  if (decision.reason) return { result: errorResult(`Plan rejected: ${decision.reason}`), approved: false };
  return {
    result: okResult("The user wants changes to this plan before approving. Continue investigating and refine it."),
    approved: false,
  };
}
