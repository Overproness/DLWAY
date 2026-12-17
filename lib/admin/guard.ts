import { cache } from "react";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { adminFromRefreshCookie, type AdminDecision } from "./access";

// The layout and the page both ask during one request; `cache` makes that one database lookup instead of two.
const decide = cache(async (): Promise<AdminDecision> => adminFromRefreshCookie((await cookies()).get("dlway_refresh")?.value));

/** Every admin page asks again, because a layout is not rendered again when someone moves between pages in the browser. Not an admin: the page does not exist. */

export async function requireAdmin(): Promise<Extract<AdminDecision, { ok: true }>> {
  const decision = await decide();
  if (!decision.ok) notFound();
  return decision;
}
