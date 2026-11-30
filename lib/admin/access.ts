// Who may open the admin panel: accounts named in DLWAY_ADMIN_ACCOUNTS (same syntax as the exclusion list: an email, *@domain or
// uid:…), signed in with a valid session, and with two-factor sign-in switched on. Anyone else is told the page does not exist, so the
// panel's existence is not revealed. The list is read on the server and never sent to a browser.

import { isExcludedAccount, parseExclusions, type AccountRef } from "@/lib/analytics/exclusion";

export function isAdminAccount(account: AccountRef, adminList: string | string[] | undefined | null = process.env.DLWAY_ADMIN_ACCOUNTS): boolean {
  const entries = Array.isArray(adminList) ? adminList : parseExclusions(adminList);
  return isExcludedAccount(account, entries);
}

export type AdminDecision =
  | { ok: true; id: string; email: string; name: string }
  | { ok: false; reason: "not-admin" | "needs-two-factor" };

/** The decision from facts already looked up, so it is tested without a session. */
export function decideAdmin(input: { user: { id: string; email: string; name: string } | null; twoFactorEnabled: boolean; adminList?: string | string[] | null }): AdminDecision {
  const { user } = input;
  if (!user || !isAdminAccount({ userId: user.id, email: user.email }, input.adminList ?? process.env.DLWAY_ADMIN_ACCOUNTS)) return { ok: false, reason: "not-admin" };
  if (!input.twoFactorEnabled) return { ok: false, reason: "needs-two-factor" };
  return { ok: true, id: user.id, email: user.email, name: user.name };
}

/** The signed-in account behind a refresh-token cookie, checked as the Studio page checks it (signature, not used before, account exists). */
export async function adminFromRefreshCookie(token: string | undefined): Promise<AdminDecision> {
  if (!token) return { ok: false, reason: "not-admin" };
  const { verifyRefreshToken, isRefreshTokenValid, findUserById } = await import("@/app/api/auth/_lib");
  const session = await verifyRefreshToken(token).catch(() => null);
  if (!session?.sub || !(await isRefreshTokenValid(token).catch(() => false))) return { ok: false, reason: "not-admin" };
  const user = await findUserById(session.sub).catch(() => null);
  if (!user) return { ok: false, reason: "not-admin" };
  // Look at the list before asking about two-factor, so a stranger learns nothing from the answer.
  if (!isAdminAccount({ userId: user.id, email: user.email })) return { ok: false, reason: "not-admin" };
  const { getUserTwoFactorInfo } = await import("@/lib/db-helpers");
  const two = await getUserTwoFactorInfo(user.id).catch(() => null);
  return decideAdmin({ user: { id: user.id, email: user.email, name: user.name }, twoFactorEnabled: two?.enabled === true });
}
