import { NextRequest, NextResponse } from "next/server";
import { verifyAccessToken } from "@/app/api/auth/_lib";

export interface AuthenticatedDatabaseUser {
  id: string;
  email: string;
  name: string;
}

export type RouteAuthResult =
  | { ok: true; user: AuthenticatedDatabaseUser }
  | { ok: false; response: NextResponse };

export async function requireDatabaseUser(
  req: NextRequest,
): Promise<RouteAuthResult> {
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

  return {
    ok: true,
    user: {
      id: decoded.sub,
      email: decoded.email,
      name: decoded.name,
    },
  };
}
