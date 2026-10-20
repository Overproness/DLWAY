import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { boundedJson } from "@/lib/ai/http";
import { AiExecutionGrant } from "@/lib/ai/server-models";
import { getServerAiPolicy, assertServerFeature } from "@/lib/ai/server-policy";
import { AIError, errorEnvelope } from "@/lib/ai/errors";
import { assertGrantScope } from "@/lib/ai/agent/grant-policy";
export const runtime = "nodejs";
const approvalSchema = z.object({ projectId: z.string().min(1).max(200), planHash: z.string().regex(/^[a-f0-9]{64}$/), capabilities: z.array(z.string().max(150)).min(1).max(100), destinations: z.array(z.string().url()).max(100) }).strict();
export async function POST(request: NextRequest) {
  const auth = await requireUser(request); if (!auth.ok) return auth.response;
  try {
    const body = approvalSchema.parse(await boundedJson(request, 32768));
    const policy = await getServerAiPolicy(auth.user.id); assertServerFeature(policy, "globalAgent", body.projectId);
    try { assertGrantScope(policy, body.projectId, body.capabilities, body.destinations); } catch (error) { throw new AIError("FORBIDDEN", error instanceof Error ? error.message : "Execution scope is not permitted.", false, 403); }
    const grantId = randomUUID(), expiresAt = new Date(Date.now() + 86400000);
    await AiExecutionGrant.create({ ...body, grantId, userId: auth.user.id, policyVersion: policy.policyVersion, expiresAt });
    return Response.json({ id: grantId, expiresAt: expiresAt.getTime() });
  } catch (error) { return Response.json(errorEnvelope(error instanceof z.ZodError ? new AIError("SCHEMA_INVALID", "Invalid execution approval.") : error), { status: error instanceof AIError ? error.status : 400 }); }
}
export async function GET(request: NextRequest) {
  const auth = await requireUser(request); if (!auth.ok) return auth.response;
  const policy = await getServerAiPolicy(auth.user.id);
  const grant = await AiExecutionGrant.findOne({ grantId: request.nextUrl.searchParams.get("id"), userId: auth.user.id, revoked: false, expiresAt: { $gt: new Date() }, policyVersion: policy.policyVersion }).lean();
  return grant ? Response.json({ valid: true, planHash: grant.planHash }) : Response.json({ code: "APPROVAL_EXPIRED", message: "Execution approval expired, was revoked, or its policy changed." }, { status: 403 });
}
export async function DELETE(request: NextRequest) {
  const auth = await requireUser(request); if (!auth.ok) return auth.response;
  await getServerAiPolicy(auth.user.id);
  await AiExecutionGrant.updateOne({ grantId: request.nextUrl.searchParams.get("id"), userId: auth.user.id }, { $set: { revoked: true } });
  return Response.json({ revoked: true });
}
