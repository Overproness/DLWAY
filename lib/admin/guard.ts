import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { adminFromRefreshCookie, type AdminDecision } from "./access";

/** Every admin page asks again, because a layout is not rendered again when someone moves between pages in the browser. Not an admin: the page does not exist. */
export async function requireAdmin(): Promise<Extract<AdminDecision, { ok: true }>> {
  const decision = await adminFromRefreshCookie((await cookies()).get("dlway_refresh")?.value);
  if (!decision.ok) notFound();
  return decision;
}
