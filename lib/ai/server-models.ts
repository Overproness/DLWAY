import mongoose, { Schema } from "mongoose";

const preferenceSchema = new Schema({ userId: { type: String, unique: true, required: true }, restrictions: Schema.Types.Mixed, controls: Schema.Types.Mixed }, { timestamps: true });
const organizationSchema = new Schema({ organizationId: { type: String, unique: true, required: true }, name: String, policy: Schema.Types.Mixed }, { timestamps: true });
const membershipSchema = new Schema({ userId: { type: String, unique: true, required: true }, organizationId: { type: String, required: true, index: true }, role: { type: String, enum: ["owner", "admin", "member"], required: true } }, { timestamps: true });
const auditSchema = new Schema({ organizationId: String, userId: String, action: String, revision: Number, at: { type: Date, default: Date.now } });
const usageSchema = new Schema({ key: { type: String, unique: true }, requests: { type: Number, default: 0 }, tokens: { type: Number, default: 0 }, surfaces: { type: Schema.Types.Mixed, default: {} }, expiresAt: Date });
usageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const reservationSchema = new Schema({ reservationId: { type: String, unique: true }, key: String, runKey: String, tokens: Number, surface: String, settled: { type: Boolean, default: false }, expiresAt: Date });
reservationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const approvalSchema = new Schema({ grantId: { type: String, unique: true }, userId: { type: String, index: true }, projectId: String, planHash: String, policyVersion: String, capabilities: [String], destinations: [String], expiresAt: Date, revoked: { type: Boolean, default: false } });
approvalSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const AiPreference = mongoose.models.AiPreference ?? mongoose.model("AiPreference", preferenceSchema);
export const AiOrganization = mongoose.models.AiOrganization ?? mongoose.model("AiOrganization", organizationSchema);
export const AiMembership = mongoose.models.AiMembership ?? mongoose.model("AiMembership", membershipSchema);
export const AiPolicyAudit = mongoose.models.AiPolicyAudit ?? mongoose.model("AiPolicyAudit", auditSchema);
export const AiDailyUsage = mongoose.models.AiDailyUsage ?? mongoose.model("AiDailyUsage", usageSchema);
export const AiUsageReservation = mongoose.models.AiUsageReservation ?? mongoose.model("AiUsageReservation", reservationSchema);
export const AiExecutionGrant = mongoose.models.AiExecutionGrant ?? mongoose.model("AiExecutionGrant", approvalSchema);
