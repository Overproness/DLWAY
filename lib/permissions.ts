// lib/permissions.ts
import { PLANS, PlanType } from "./plans";

export function canUseFeature(
  plan: PlanType,
  feature: "apiCalls" | "storage" | "models",
  current: number
): boolean {
  const limits = PLANS[plan];
  if (feature === "apiCalls")  return current < limits.apiCallsLimit;
  if (feature === "storage")   return current < limits.storageGb;
  if (feature === "models")    return current < limits.modelsLimit;
  return false;
}