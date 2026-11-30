// Who may open the admin panel: accounts named in DLWAY_ADMIN_ACCOUNTS, signed in with a valid session. Anyone else is told the page does
// not exist, so the panel's existence is not revealed. The list is read on the server and never sent to a browser.
//
// Only one account at a time can be named, by its email address or its id (uid:…). A whole domain (*@yourcompany.com) is ignored here:
// signing up does not check that a person owns the address they give, so anyone could make an account at that domain and walk in. (The
// list of accounts left out of the numbers does accept domains.) For the same reason, name an address that already has an account.

import { isExcludedAccount, parseExclusions, type AccountRef } from "@/lib/analytics/exclusion";

const isDomainEntry = (entry: string): boolean => entry.startsWith("@") || entry.startsWith("*@");

export function isAdminAccount(account: AccountRef, adminList: string | string[] | undefined | null = process.env.DLWAY_ADMIN_ACCOUNTS): boolean {
  const entries = (Array.isArray(adminList) ? adminList : parseExclusions(adminList)).filter((entry) => !isDomainEntry(entry.trim()));
  return isExcludedAccount(account, entries);
}

export type AdminDecision = { ok: true; id: string; email: string; name: string } | { ok: false };

/** The decision from facts already looked up, so it is tested without a session. */
export function decideAdmin(input: { user: { id: string; email: string; name: string } | null; adminList?: string | string[] | null }): AdminDecision {
  const { user } = input;
  if (!user || !isAdminAccount({ userId: user.id, email: user.email }, input.adminList ?? process.env.DLWAY_ADMIN_ACCOUNTS)) return { ok: false };
  return { ok: true, id: user.id, email: user.email, name: user.name };
}

/** The signed-in account behind a refresh-token cookie, checked as the Studio page checks it (signature, not used before, account exists). */
export async function adminFromRefreshCookie(token: string | undefined): Promise<AdminDecision> {
  if (!token) return { ok: false };
  const { verifyRefreshToken, isRefreshTokenValid, findUserById } = await import("@/app/api/auth/_lib");
  const session = await verifyRefreshToken(token).catch(() => null);
  if (!session?.sub || !(await isRefreshTokenValid(token).catch(() => false))) return { ok: false };
  const user = await findUserById(session.sub).catch(() => null);
  return decideAdmin({ user: user ? { id: user.id, email: user.email, name: user.name } : null });
}
