// lib/api-auth.ts
//
// Shared Bearer-token authentication for API routes. Extracted so every
// protected route (database proxy, copilot, account) checks access tokens
// the same way instead of each hand-rolling the header parse + verify.

import { NextRequest, NextResponse } from "next/server";
import { verifyAccessToken } from "@/app/api/auth/_lib";
import { guardAiApiRequest } from "@/lib/ai/server-policy";

export interface AuthenticatedApiUser {
  id: string;
  email: string;
  name: string;
}

export type RequireUserResult =
  | { ok: true; user: AuthenticatedApiUser }
  | { ok: false; response: Response };

export async function requireUser(req: NextRequest): Promise<RequireUserResult> {
  const authHeader = req.headers.get("authorization");
  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7)
    : undefined;

  if (!token) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const decoded = await verifyAccessToken(token);
  if (!decoded?.sub) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const denied = await guardAiApiRequest(req, decoded.sub);
  if (denied) return { ok: false, response: denied };

  return {
    ok: true,
    user: {
      id: decoded.sub,
      email: decoded.email,
      name: decoded.name,
    },
  };
}
