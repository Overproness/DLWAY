import { NextRequest } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { boundedJson } from "@/lib/ai/http";
import { policyLayerSchema } from "@/lib/ai/policy";
import { getServerAiPolicy } from "@/lib/ai/server-policy";
import { AiOrganization, AiPolicyAudit } from "@/lib/ai/server-models";
import { AIError, errorEnvelope } from "@/lib/ai/errors";
export const runtime = "nodejs";
export async function GET(request: NextRequest) {
  const auth = await requireUser(request); if (!auth.ok) return auth.response;
  try {
    const policy = await getServerAiPolicy(auth.user.id);
    const audit = policy.organizationId && policy.role !== "member" ? await AiPolicyAudit.find({ organizationId: policy.organizationId }).sort({ at: -1 }).limit(50).select("action revision at userId -_id").lean() : [];
    const organization = policy.organizationId && policy.role !== "member" ? await AiOrganization.findOne({ organizationId: policy.organizationId }).select("policy -_id").lean() : null;
    return Response.json({ policy, organizationPolicy: organization?.policy ?? null, audit }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return Response.json(errorEnvelope(error), { status: 503 }); }
}
export async function PATCH(request: NextRequest) {
  const auth = await requireUser(request); if (!auth.ok) return auth.response;
  try {
    const current = await getServerAiPolicy(auth.user.id);
    if (!current.organizationId || !["owner", "admin"].includes(current.role ?? "")) throw new AIError("FORBIDDEN", "Only organization administrators can change industry policy.", false, 403);
    const body = policyLayerSchema.safeParse(await boundedJson(request, 65536));
    if (!body.success) throw new AIError("SCHEMA_INVALID", "Invalid organization policy.");
    const record = await AiOrganization.findOne({ organizationId: current.organizationId }).lean();
    const revision = Number(record?.policy?.revision ?? 0);
    if (body.data.revision !== revision) throw new AIError("POLICY_CONFLICT", "The policy changed. Reload before saving.", false, 409);
    const updated = await AiOrganization.updateOne({ organizationId: current.organizationId, "policy.revision": revision }, { $set: { policy: { ...body.data, revision: revision + 1 } } });
    if (updated.modifiedCount !== 1) throw new AIError("POLICY_CONFLICT", "The policy changed. Reload before saving.", false, 409);
    await AiPolicyAudit.create({ organizationId: current.organizationId, userId: auth.user.id, action: "policy.updated", revision: revision + 1 });
    return Response.json({ policy: await getServerAiPolicy(auth.user.id) });
  } catch (error) { return Response.json(errorEnvelope(error), { status: error instanceof AIError ? error.status : 503 }); }
}
