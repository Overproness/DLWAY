// Whether an account has been through the Studio's first-run tour. The tour used to remember this only in the browser, so it came back
// on another browser, another address of the site or after the site's storage was cleared. It is now kept on the account too.

/** Accounts made before the tour was remembered on the account: they were offered it when they started, so it is not offered again. */
export const ONBOARDING_RECORDED_FROM = new Date("2026-12-17T00:00:00Z");

export function accountOnboarded(user: { onboardedAt?: Date | string | null; createdAt?: Date | string | null }): boolean {
  if (user.onboardedAt) return true;
  return !!user.createdAt && new Date(user.createdAt).getTime() < ONBOARDING_RECORDED_FROM.getTime();
}
