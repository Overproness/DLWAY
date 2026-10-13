import { requireUser, type AuthenticatedApiUser, type RequireUserResult } from "@/lib/api-auth";

export type AuthenticatedDatabaseUser = AuthenticatedApiUser;
export type RouteAuthResult = RequireUserResult;

export const requireDatabaseUser = requireUser;
