import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { boundedJson } from "@/lib/ai/http";
import { agentControlsSchema, restrictionsSchema } from "@/lib/ai/policy";
import { getServerAiPolicy } from "@/lib/ai/server-policy";
import { AiDailyUsage, AiPreference } from "@/lib/ai/server-models";
import { AIError, errorEnvelope } from "@/lib/ai/errors";
import { networkPolicyCookie } from "@/lib/ai/network-cookie";
export const runtime = "nodejs";
export async function GET(request: NextRequest) {
  const auth = await requireUser(request); if (!auth.ok) return auth.response;
  try {
    const policy = await getServerAiPolicy(auth.user.id);
    const usage = await AiDailyUsage.findOne({ key: `${auth.user.id}:${new Date().toISOString().slice(0, 10)}` }).lean();
    return Response.json({ policy, usage: { requests: usage?.requests ?? 0, tokens: usage?.tokens ?? 0, surfaces: usage?.surfaces ?? {}, costUsd: null } }, { headers: { "Cache-Control": "no-store", "Set-Cookie": networkPolicyCookie(policy) } });
  } catch (error) { return Response.json(errorEnvelope(error), { status: 503 }); }
}
const settingsSchema = z.object({ restrictions: restrictionsSchema, controls: agentControlsSchema }).strict();
export async function PATCH(request: NextRequest) {
  const auth = await requireUser(request); if (!auth.ok) return auth.response;
  try {
    const body = settingsSchema.parse(await boundedJson(request, 32768));
    const current = await getServerAiPolicy(auth.user.id);
    if (current.mode === "industry-gateway" && body.controls.excludedColumns.length) throw new AIError("DESTINATION_BLOCKED", "Private column restrictions must be saved directly to the company gateway.", false, 403);
    await AiPreference.updateOne({ userId: auth.user.id }, { $set: body }, { upsert: true });
    return Response.json({ policy: await getServerAiPolicy(auth.user.id) });
  } catch (error) { return Response.json(errorEnvelope(error instanceof z.ZodError ? new AIError("SCHEMA_INVALID", "Invalid AI settings.") : error), { status: error instanceof z.ZodError ? 400 : error instanceof AIError ? error.status : 503 }); }
}
