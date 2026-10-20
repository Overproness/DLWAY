import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { boundedJson } from "@/lib/ai/http";
import { getServerAiPolicy } from "@/lib/ai/server-policy";
import { AiMembership, AiPolicyAudit } from "@/lib/ai/server-models";
import { User } from "@/lib/models";
import { AIError, errorEnvelope } from "@/lib/ai/errors";
export const runtime = "nodejs";
const memberSchema = z.object({ email: z.string().email().max(254), role: z.enum(["admin", "member"]).nullable() }).strict();
export async function GET(request: NextRequest) {
  const auth = await requireUser(request); if (!auth.ok) return auth.response;
  try {
    const policy = await getServerAiPolicy(auth.user.id);
    if (!policy.organizationId || !["owner", "admin"].includes(policy.role ?? "")) throw new AIError("FORBIDDEN", "Organization administration is required.", false, 403);
    const rows = await AiMembership.find({ organizationId: policy.organizationId }).limit(500).select("userId role -_id").lean();
    const users = await User.find({ userId: { $in: rows.map(row => row.userId) } }).select("userId email name -_id").lean();
    return Response.json({ members: rows.map(row => ({ ...row, ...users.find(user => user.userId === row.userId) })) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return Response.json(errorEnvelope(error), { status: error instanceof AIError ? error.status : 503 }); }
}
export async function PATCH(request: NextRequest) {
  const auth = await requireUser(request); if (!auth.ok) return auth.response;
  try {
    const policy = await getServerAiPolicy(auth.user.id);
    if (!policy.organizationId || !["owner", "admin"].includes(policy.role ?? "")) throw new AIError("FORBIDDEN", "Organization administration is required.", false, 403);
    const input = memberSchema.parse(await boundedJson(request, 4096));
    const user = await User.findOne({ email: input.email.toLowerCase().trim() }).select("userId -_id").lean();
    if (!user) throw new AIError("NOT_FOUND", "This person must first create an account on this Studio installation.", false, 404);
    const current = await AiMembership.findOne({ userId: user.userId }).lean();
    if (current && current.organizationId !== policy.organizationId) throw new AIError("FORBIDDEN", "This account already belongs to another organization.", false, 409);
    // Owners are provisioned by the installation operator. Web requests can never remove the last owner.
    if (current?.role === "owner") throw new AIError("FORBIDDEN", "Owner membership is managed by the installation operator.", false, 403);
    if (policy.role !== "owner" && (current?.role === "admin" || input.role === "admin")) throw new AIError("FORBIDDEN", "Only an owner can manage administrator membership.", false, 403);
    const filter = { userId: user.userId, organizationId: policy.organizationId, role: current?.role ?? "member" };
    if (!input.role) await AiMembership.deleteOne(filter);
    else if (current) {
      const result = await AiMembership.updateOne(filter, { $set: { role: input.role } });
      if (!result.matchedCount) throw new AIError("CONFLICT", "Membership changed. Reload before trying again.", false, 409);
    } else await AiMembership.create({ userId: user.userId, organizationId: policy.organizationId, role: input.role });
    await AiPolicyAudit.create({ organizationId: policy.organizationId, userId: auth.user.id, action: `member.${input.role ?? "removed"}:${user.userId}`, revision: policy.revision });
    return Response.json({ ok: true });
  } catch (error) { return Response.json(errorEnvelope(error), { status: error instanceof AIError ? error.status : 400 }); }
}
