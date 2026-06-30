import type { PipelineStep } from "../types";
import { getAllTransforms } from "../registry";

export interface LLMWranglingRequest {
  columnSample: { name: string; values: unknown[]; type: string }[];
  instruction: string;
}

export interface LLMWranglingResult {
  proposedSteps: PipelineStep[];
  reasoning: string;
}

export async function requestLLMWrangling(
  request: LLMWranglingRequest,
): Promise<LLMWranglingResult> {
  const transforms = getAllTransforms();
  const transformSummary = transforms.map(t => ({
    id: t.id,
    name: t.name,
    category: t.category,
    description: (t as unknown as Record<string, unknown>)["description"] as string ?? "",
    params: Object.keys(t.paramsSchema.properties).join(", "),
  }));

  const systemPrompt = `You are a data preprocessing expert. Given a dataset column sample and a user instruction, propose a list of preprocessing steps using ONLY the transforms available in the registry below.

Available transforms:
${JSON.stringify(transformSummary, null, 2)}

Respond with valid JSON matching this schema:
{
  "reasoning": "brief explanation",
  "steps": [
    {
      "id": "<nanoid-placeholder>",
      "transformId": "<exact-transform-id-from-list>",
      "params": { /* valid params for the transform */ },
      "enabled": true,
      "label": "<optional human label>"
    }
  ]
}

Rules:
- Only use transformId values from the Available transforms list.
- Params must match the transform's paramsSchema.
- If you cannot satisfy the request with available transforms, say so in reasoning and return empty steps.`;

  const userPrompt = `Column sample:
${JSON.stringify(request.columnSample, null, 2)}

Instruction: ${request.instruction}`;

  const res = await fetch("/api/studio/copilot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
      maxTokens: 2048,
    }),
  });

  if (!res.ok) throw new Error(`Copilot API error: ${res.status}`);

  const json = await res.json() as { content: string };
  let parsed: { reasoning: string; steps: PipelineStep[] };
  try {
    // Extract JSON block if the model wrapped it in markdown
    const raw = json.content.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    throw new Error("Copilot returned malformed JSON");
  }

  // Validate proposed transform IDs against registry
  const validIds = new Set(transforms.map(t => t.id));
  const validSteps = (parsed.steps ?? []).filter(s => validIds.has(s.transformId));

  return { proposedSteps: validSteps, reasoning: parsed.reasoning ?? "" };
}
