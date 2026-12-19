// In guest mode (lib/guest.ts) the Studio's requests to DLWAY's own server routes are answered here, not sent: the routes would refuse
// a visitor without an account anyway, and this way the feature says why, once, with a way to sign up. Requests to other sites (a
// dataset from a URL the browser fetches itself, the libraries the Studio loads) are not touched.
import { toast } from "sonner";
import { GUEST_BLOCKED_MESSAGE, guestMayCall } from "./guest";

let installed = false;
const logged = new Set<string>();

/** Requests the Studio makes on its own as it opens (not something the person asked for): refused without a word. */
const QUIET: RegExp[] = [];
const quiet = (pathname: string) => QUIET.some((pattern) => pattern.test(pathname));
let lastNotice = 0;

export function installGuestFetchGuard(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    let url: URL | null = null;
    try {
      url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
    } catch {
      url = null;
    }
    if (url && url.origin === window.location.origin && url.pathname.startsWith("/api/") && !guestMayCall(url.pathname)) {
      if (!logged.has(url.pathname)) {
        logged.add(url.pathname);
        console.info(`[trial] not sent (needs an account): ${url.pathname}`);
      }
      if (!quiet(url.pathname)) notifyGuestBlocked();
      return Promise.resolve(new Response(JSON.stringify({ error: GUEST_BLOCKED_MESSAGE, guest: true }), { status: 403, headers: { "content-type": "application/json" } }));
    }
    return original(input as RequestInfo, init);
  };
}

/** Says, at most every 20 seconds, that what was tried needs an account. */
export function notifyGuestBlocked(): void {
  const now = Date.now();
  if (now - lastNotice < 20_000) return;
  lastNotice = now;
  toast("This needs a free account", {
    description: "The trial runs everything that works in your browser. AI, databases, imports and deployments need an account.",
    action: { label: "Sign up free", onClick: () => window.location.assign("/signup?from=trial") },
    duration: 8000,
  });
}
