// Installation-operator tool. Run from the application root; no public organization bootstrap endpoint.
import mongoose from "mongoose";
import { randomUUID, createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import nextEnv from "@next/env";
import { AiOrganization, AiMembership, AiPolicyAudit } from "../lib/ai/server-models.ts";
import { policyLayerSchema } from "../lib/ai/policy.ts";
nextEnv.loadEnvConfig(process.cwd());
const [command, ...args] = process.argv.slice(2);
const option = name => { const index = args.indexOf(`--${name}`); return index >= 0 ? args[index + 1] : undefined; };
const required = name => { const value = option(name); if (!value) throw new Error(`Missing --${name}.`); return value; };
if (!command || command === "help") {
  console.log("Usage: node scripts/manage-ai-organization.mjs create --name NAME --owner EMAIL [--policy FILE]\n       node scripts/manage-ai-organization.mjs member --organization ID --email EMAIL --role owner|admin|member\n       node scripts/manage-ai-organization.mjs policy --organization ID --file FILE\n       node scripts/manage-ai-organization.mjs gateway-token --email EMAIL\nUses MONGODB_URI and, for a short-lived company token, JWT_SECRET from this installation. Owner removal is deliberately unavailable.");
  process.exit(0);
}
try {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required.");
  await mongoose.connect(process.env.MONGODB_URI);
  await Promise.all([AiOrganization.init(), AiMembership.init(), AiPolicyAudit.init()]);
  const users = mongoose.connection.collection("users");
  const findUser = async email => { const user = await users.findOne({ email: email.trim().toLowerCase() }); if (!user?.userId) throw new Error("The account must first exist on this Studio installation."); return user; };
  if (command === "create") {
    const user = await findUser(required("owner"));
    if (await AiMembership.exists({ userId: user.userId })) throw new Error("The owner already belongs to an organization.");
    const organizationId = randomUUID(), file = option("policy"), policy = policyLayerSchema.parse(file ? JSON.parse(await readFile(file, "utf8")) : {});
    await AiOrganization.create({ organizationId, name: required("name"), policy });
    try { await AiMembership.create({ userId: user.userId, organizationId, role: "owner" }); }
    catch (error) { await AiOrganization.deleteOne({ organizationId }); throw error; }
    await AiPolicyAudit.create({ organizationId, userId: "installation-operator", action: `organization.created:${user.userId}`, revision: policy.revision });
    console.log(`Created organization ${organizationId}.`);
  } else if (command === "member") {
    const organizationId = required("organization"), role = required("role"), user = await findUser(required("email"));
    if (!["owner", "admin", "member"].includes(role)) throw new Error("Role must be owner, admin or member.");
    if (!await AiOrganization.exists({ organizationId })) throw new Error("Organization does not exist.");
    const previous = await AiMembership.findOne({ userId: user.userId }).lean();
    if (previous && previous.organizationId !== organizationId) throw new Error("Account belongs to a different organization.");
    if (previous?.role === "owner" && role !== "owner") throw new Error("Owner demotion is unavailable; retain an owner for recovery.");
    await AiMembership.updateOne({ userId: user.userId }, { $set: { organizationId, role } }, { upsert: true });
    await AiPolicyAudit.create({ organizationId, userId: "installation-operator", action: `member.${role}:${user.userId}` }); console.log("Membership saved.");
  } else if (command === "policy") {
    const organizationId = required("organization"), policy = policyLayerSchema.parse(JSON.parse(await readFile(required("file"), "utf8")));
    const previous = await AiOrganization.findOne({ organizationId }).lean(); if (!previous) throw new Error("Organization does not exist.");
    const revision = Number(previous.policy?.revision ?? 0);
    const result = await AiOrganization.updateOne({ organizationId, "policy.revision": revision }, { $set: { policy: { ...policy, revision: revision + 1 } } });
    if (result.modifiedCount !== 1) throw new Error("Policy changed concurrently; reload and try again.");
    await AiPolicyAudit.create({ organizationId, userId: "installation-operator", action: "policy.updated", revision: revision + 1 }); console.log("Organization policy saved. Installation restrictions remain authoritative.");
  } else if (command === "gateway-token") {
    if (!process.env.JWT_SECRET) throw new Error("The company installation JWT_SECRET is required.");
    const user = await findUser(required("email")), now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url"), body = Buffer.from(JSON.stringify({ typ: "access", sub: user.userId, email: user.email, name: user.name, iat: now, exp: now + 600 })).toString("base64url");
    const signature = createHmac("sha256", process.env.JWT_SECRET).update(`${header}.${body}`).digest("base64url");
    console.log(`${header}.${body}.${signature}`);
  } else throw new Error("Unknown command. Use help for the supported operations.");
} catch (error) {
  // Do not dump driver errors: they may contain connection credentials.
  console.error(error instanceof mongoose.Error ? "The organization database operation failed. Check the company database connection." : error instanceof SyntaxError ? "Invalid policy JSON." : String(error.message).replace(/mongodb[^\s]+/gi, "[database connection]")); process.exitCode = 1;
} finally { await mongoose.disconnect(); }
