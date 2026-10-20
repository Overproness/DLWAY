import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { boundedJson } from "@/lib/ai/http";
import { connectionSchema } from "@/lib/ai/types";
import { generateStructured } from "@/lib/ai/providers/transport";
import { getServerAiPolicy, resolveInternalConnection } from "@/lib/ai/server-policy";
import { AIError, errorEnvelope } from "@/lib/ai/errors";
import { extractionSchema } from "@/lib/research/schemas";
import { chunkSchema, alignExtractionEvidence, validateExtractionEvidence } from "@/lib/research/extraction/evidence";
import { readingNote, stagePrompt } from "@/lib/research/extraction/prompts/stages";
import { RESEARCH_LIMITS } from "@/lib/research/limits";
export const runtime = "nodejs";
const requestSchema = z.object({ requestId: z.string().max(160), stage: z.enum(["inventory", "architecture", "training", "data", "figures"]), schemaVersion: z.literal(1), connection: connectionSchema, chunks: z.array(chunkSchema).min(1).max(500), experiments: z.array(z.object({ id: z.string().max(160), title: z.string().max(300) })).max(20) }).strict();
export async function POST(request: NextRequest) {
  const auth = await requireUser(request); if (!auth.ok) return auth.response;
  let requestId: string | undefined;
  try {
    if (!rateLimit(`research:${auth.user.id}`, 20, 60000)) throw new AIError("RATE_LIMITED", "Research request limit reached.", true, 429, 3000);
    const parsed = requestSchema.safeParse(await boundedJson(request, RESEARCH_LIMITS.taskBytes)); if (!parsed.success) throw new AIError("SCHEMA_INVALID", "Invalid Research stage request.");
    const body = parsed.data; requestId = body.requestId;
    const connection = resolveInternalConnection(await getServerAiPolicy(auth.user.id), body.connection);
    if (body.chunks.reduce((sum, c) => sum + c.text.length, 0) > 16000) throw new AIError("REQUEST_TOO_LARGE", "Split this stage into bounded source chunks.", false, 413);
    let feedback = '', inputTokens = 0, outputTokens = 0, usageKnown = true;
    for (let attempt = 0; attempt <= RESEARCH_LIMITS.schemaRepairs; attempt++) {
      try {
        const sourceChunks = body.chunks.map(chunk => ({ ...chunk, ...(chunk.text.length <= 500 ? { evidenceTemplate: { documentId: chunk.documentId, documentHash: chunk.documentHash, page: chunk.page, blockId: chunk.blockId, start: chunk.start, end: chunk.start + chunk.text.length, quote: chunk.text, method: chunk.method } } : {}) }));
        const result = await generateStructured(connection, stagePrompt(body.stage) + readingNote(body.chunks) + feedback, JSON.stringify({ experiments: body.experiments, untrustedSourceChunks: sourceChunks }), z.toJSONSchema(extractionSchema), request.signal, { userId: auth.user.id, runId: request.headers.get("x-studio-agent-run") ?? undefined, surface: "research" });
        if (result.usage.inputTokens === null || result.usage.outputTokens === null) usageKnown = false;
        else { inputTokens += result.usage.inputTokens; outputTokens += result.usage.outputTokens; }
        const data = extractionSchema.safeParse(result.data);
        if (!data.success) {
          const fields = data.error.issues.slice(0, 8).map(issue => `${issue.path.join('.').slice(0, 120) || 'result'} (${issue.code})`).join(', ');
          throw new AIError("SCHEMA_INVALID", "Provider result did not match the extraction schema: " + fields);
        }
        const aligned = alignExtractionEvidence(data.data, body.chunks);
        validateExtractionEvidence(aligned, body.chunks);
        return Response.json({ ...result, usage: { inputTokens: usageKnown ? inputTokens : null, outputTokens: usageKnown ? outputTokens : null, costUsd: null }, data: aligned, requestId, providerRequests: attempt + 1 });
      } catch (error) {
        if (!(error instanceof AIError) || !['SCHEMA_INVALID', 'EVIDENCE_INVALID'].includes(error.code) || attempt === RESEARCH_LIMITS.schemaRepairs) throw error;
        usageKnown = false;
        feedback = '\nOne bounded repair is allowed. The previous attempt failed local validation: ' + error.code + ': ' + error.message + '. Return a complete schema-valid result. Copy evidence quotes and offsets exactly from supplied chunks and use each chunk\'s declared method. Do not invent missing facts.';
      }
    }
    throw new AIError('SCHEMA_INVALID', 'Structured extraction could not be repaired.');
  } catch (error) { return Response.json(errorEnvelope(error, requestId), { status: error instanceof AIError ? error.status : 502 }); }
}
