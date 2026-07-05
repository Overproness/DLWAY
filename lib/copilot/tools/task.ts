import { z } from "zod";
import type { ToolContext } from "../types";
import { discoverCustomAgents, findPersona } from "../custom-agents";
import { errorResult, okResult, type ToolModule } from "./tool-module";

const taskSchema = z.object({
  prompt: z.string().min(1),
  context: z.string().optional(),
  agent: z.string().optional(),
});

export const taskTool: ToolModule = {
  definition: {
    name: "task",
    description:
      "Spawn an independent subagent with its own context window to work on a specific task in parallel. Optionally delegate to a named persona defined in .dlway/agents/*.md via `agent`.",
    input_schema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "The task for the subagent to complete." },
        context: { type: "string", description: "Optional extra context to hand the subagent." },
        agent: { type: "string", description: "Optional name of a custom persona from .dlway/agents/*.md." },
      },
      required: ["prompt"],
    },
  },
  async execute(rawInput, ctx: ToolContext) {
    const parsed = taskSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    if (!ctx.spawnSubagent) {
      return errorResult("Subagents aren't available here (nested spawning is disabled, or the parent session has them off).");
    }

    let toolNames: string[] | undefined;
    let label = "subagent";
    let personaPrompt: string | undefined;
    let model: string | undefined;

    if (parsed.data.agent) {
      const persona = findPersona(discoverCustomAgents(ctx.getFiles()), parsed.data.agent);
      if (!persona) {
        return errorResult(`No persona named "${parsed.data.agent}" found in .dlway/agents/*.md.`);
      }
      toolNames = persona.tools.length > 0 ? persona.tools : undefined;
      label = persona.name;
      personaPrompt = persona.systemPrompt;
      model = persona.model;
    }

    const result = await ctx.spawnSubagent(parsed.data.prompt, {
      context: parsed.data.context,
      toolNames,
      label,
      personaPrompt,
      model,
    });
    return okResult(result);
  },
};
