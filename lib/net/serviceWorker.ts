// The site's one service worker, public/sw.js (trust_and_gpu_plan.md, W4). The Studio registers it with ?app=1 in a production build,
// which lets a browser that has opened the Studio open it again without a connection. Keeping Python or the Studio's libraries for
// offline use (lib/pipelines/code/pythonOffline.ts) registers the same worker, so the two never replace each other. On the development
// server it is registered without app=1 and only keeps what the person asked to keep, since development files change under one name.

export const SITE_WORKER_PATH = "/sw.js";

/** Whether this build keeps the Studio for offline use: production, or a development server started with NEXT_PUBLIC_DLWAY_OFFLINE_DEV=1. */
export const offlineStudioEnabled = (): boolean => process.env.NODE_ENV === "production" || process.env.NEXT_PUBLIC_DLWAY_OFFLINE_DEV === "1";

/** The address to register: the same one from every caller, so a registration is never swapped for a different mode. */
export const siteWorkerUrl = (): string => (offlineStudioEnabled() ? `${SITE_WORKER_PATH}?app=1` : SITE_WORKER_PATH);

/** Whether a registered worker's script is this site's worker (in either mode). */
export function isSiteWorker(scriptURL: string | undefined | null): boolean {
  if (!scriptURL) return false;
  try {
    return new URL(scriptURL, "https://dlway.invalid").pathname === SITE_WORKER_PATH;
  } catch {
    return false;
  }
}

const supported = (): boolean => typeof navigator !== "undefined" && "serviceWorker" in navigator && typeof window !== "undefined" && window.isSecureContext;

/** Registers the site's worker for the Studio, and asks it to keep this Studio page and the files the page has loaded: on the first visit
 *  they arrived before the worker was in charge. Does nothing where service workers are unavailable or offline use is not enabled. */
export async function registerSiteWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!supported() || !offlineStudioEnabled()) return null;
  try {
    const registration = await navigator.serviceWorker.register(siteWorkerUrl());
    const ready = await navigator.serviceWorker.ready;
    const files = performance
      .getEntriesByType("resource")
      .map((entry) => entry.name)
      .filter((name) => name.startsWith(window.location.origin + "/"))
      .map((name) => name.slice(window.location.origin.length));
    ready.active?.postMessage({ type: "keep-studio", page: window.location.pathname, files: [...new Set(files)] });
    return registration;
  } catch {
    return null;
  }
}

/** ?sw=off: drops every DLWAY service worker and what they kept on this browser (a way out if a worker ever misbehaves). */
export async function disableSiteWorker(): Promise<void> {
  if (!supported()) return;
  for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
  if (typeof caches !== "undefined") for (const name of await caches.keys()) if (name.startsWith("dlway-")) await caches.delete(name);
}
