// Trying the Studio without an account (/try). A guest gets everything that runs in the browser (the Data Hub, PrepFlow, the Model
// Builder, the Dashboard, Python in the page) on datasets up to GUEST_LIMITS.maxUploadBytes, and nothing that runs on DLWAY's servers
// (AI, databases, Kaggle and Hugging Face through the server, deployments, the account): every such route already requires a signed-in
// user, and in guest mode the page answers those requests itself with GUEST_BLOCKED_MESSAGE (lib/guestFetchGuard.ts) instead of
// sending them.
//
// The guest mark is a cookie (proxy.ts lets /studio through on it) that lasts GUEST_DAYS; signing in or up clears it. Work stays in
// this browser, like any project that has no folder.

export const GUEST_COOKIE = "dlway_guest";
export const GUEST_DAYS = 7;

export const GUEST_LIMITS = {
  /** A file a guest adds to the Data Hub (adult.csv, 5.5 MB, fits several times over). */
  maxUploadBytes: 25 * 1024 * 1024,
} as const;

export const GUEST_BLOCKED_MESSAGE = "This needs a free DLWAY account. The trial has everything that runs in your browser; sign up to use AI, databases and imports.";

/** The account the Studio sees in guest mode. Its id is never sent anywhere: guest requests to the server are not made. */
export const GUEST_USER = { id: "guest", email: "", name: "Guest" } as const;

export function isGuestBrowser(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie.split(";").some((part) => part.trim() === `${GUEST_COOKIE}=1`);
}

export function startGuest(): void {
  if (typeof document === "undefined") return;
  const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${GUEST_COOKIE}=1; Path=/; Max-Age=${GUEST_DAYS * 24 * 60 * 60}; SameSite=Lax${secure}`;
}

export function endGuest(): void {
  if (typeof document === "undefined") return;
  document.cookie = `${GUEST_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}

/** Server routes a guest may still call: signing in or up, and the anonymous ones every visitor uses. */
const GUEST_ALLOWED_API = [/^\/api\/auth\//, /^\/api\/analytics(\/|$)/, /^\/api\/feedback(\/|$)/, /^\/api\/health(\/|$)/, /^\/api\/status(\/|$)/];

export function guestMayCall(pathname: string): boolean {
  return GUEST_ALLOWED_API.some((pattern) => pattern.test(pathname));
}
