/* DLWAY's service worker (trust_and_gpu_plan.md, W4).
 *
 * One worker for the whole site, because a site can have only one at its root. It does two jobs:
 *
 * 1. Keeping Python and the Studio's libraries for offline use, when someone asks for it (Code step > Libraries, Settings > Packs).
 *    That is public/dlway-python-cache-sw.js, imported unchanged; it answers only for its own files and only while keeping is on.
 *
 * 2. Opening the Studio without a connection, once it has been opened with one. Registered as /sw.js?app=1 by the Studio in a
 *    production build. Then:
 *      - a Studio page is fetched from the network first; when the network fails, the copy kept from the last visit is used, with
 *        the headers it came with (its Content-Security-Policy nonce matches its scripts);
 *      - Next's build files, and the libraries and engines under /runtime-assets, /duckdb, /pdfjs and /tesseract, are named by their
 *        content or version, so a kept copy is used as it is;
 *      - the worker scripts and the few other files the Studio loads by a fixed name come from the network while there is one (they
 *        change under the same name with each release), and from the kept copy when the network fails or is slow;
 *      - nothing else is touched: no /api request, no other page, no other site.
 *    Without app=1 (the development server), it does only job 1 and drops what job 2 kept.
 *
 * The kill switch: set OFF to true and deploy. Every browser that loads the new worker drops what it kept, unregisters it, and reloads
 * its DLWAY pages from the network. A page can also do this for itself with ?sw=off (components/auth/StudioAuthGate.tsx). */

importScripts("/dlway-python-cache-sw.js");

const OFF = false;
const APP = new URL(self.location.href).searchParams.get("app") === "1";
const SHELL = "dlway-shell-v1";
const STATIC = "dlway-static-v1";
const FILES = "dlway-files-v1";
const APP_CACHES = [SHELL, STATIC, FILES];
/** Where the most recent Studio page is kept, for an address of the Studio that was never opened itself. */
const LAST_STUDIO = "/studio/__last__";
/** A whole, successful answer from this site (not an opaque or redirected one), fit to keep. */
const keepable = (response) => response.ok && (response.type === "basic" || response.type === "default") && !response.redirected;
/** Kept build files beyond this many are dropped oldest first; each release brings new names. */
const STATIC_LIMIT = 4000;

const IMMUTABLE = /^\/(_next\/static|duckdb|pdfjs|tesseract)\//;
const RUNTIME_COPIES = /^\/runtime-assets\/[^/]+\.[^/]+\/./;
const FIXED_NAMES = /^\/([a-z0-9-]+-worker\.js|papaparse\.min\.js|version\.json|icon\.svg|favicon\.ico|runtime-assets\/own-copies\.js(on)?|(brand|icon-packs|samples|schemas|deploy-runtime)\/.+)$/;

self.addEventListener("activate", (event) => {
  if (!OFF && APP) return;
  event.waitUntil(
    Promise.all(APP_CACHES.map((name) => caches.delete(name))).then(async () => {
      if (!OFF) return;
      await self.registration.unregister();
      for (const client of await self.clients.matchAll({ type: "window" })) client.navigate(client.url);
    }),
  );
});

self.addEventListener("fetch", (event) => {
  if (OFF || !APP) return;
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("range")) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // The keeping worker's own files (imported above) are its business.
  if (RUNTIME.some((pattern) => pattern.test(request.url)) || KEPT.some((pattern) => pattern.test(request.url))) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/sw.js" || url.pathname === "/dlway-python-cache-sw.js") return;
  if (request.mode === "navigate") {
    if (url.pathname === "/studio" || url.pathname.startsWith("/studio/")) event.respondWith(studioPage(request, url));
    return;
  }
  // Next's in-app navigation data differs per request and per session.
  if (request.headers.get("rsc") === "1" || url.searchParams.has("_rsc")) return;
  if (FIXED_NAMES.test(url.pathname)) return event.respondWith(refreshedInBackground(event));
  if (IMMUTABLE.test(url.pathname) || RUNTIME_COPIES.test(url.pathname)) return event.respondWith(keptAsIs(request));
});

// The first time the Studio opens, its page and the files it loaded came before this worker was in charge, so nothing kept them. The
// page then asks for them to be kept: { type: "keep-studio", page: "/studio/…", files: ["/_next/static/…", …] } (lib/net/serviceWorker.ts).
self.addEventListener("message", (event) => {
  const message = event.data || {};
  if (message.type !== "keep-studio" || OFF || !APP) return;
  event.waitUntil(keepStudio(message.page, Array.isArray(message.files) ? message.files : []));
});

async function keepStudio(page, files) {
  const origin = self.location.origin;
  if (typeof page === "string" && (page === "/studio" || page.startsWith("/studio/"))) {
    try {
      const response = await fetch(origin + page, { credentials: "same-origin" });
      if (keepable(response)) {
        const cache = await caches.open(SHELL);
        await cache.put(origin + page, response.clone());
        await cache.put(origin + LAST_STUDIO, response);
      }
    } catch {
      // No connection: the next visit keeps it.
    }
  }
  for (const file of files.slice(0, 2000)) {
    if (typeof file !== "string" || !file.startsWith("/")) continue;
    const url = new URL(file, origin);
    if (url.origin !== origin) continue;
    if (RUNTIME.some((p) => p.test(url.href)) || KEPT.some((p) => p.test(url.href))) continue;
    const name = FIXED_NAMES.test(url.pathname) ? FILES : IMMUTABLE.test(url.pathname) || RUNTIME_COPIES.test(url.pathname) ? STATIC : null;
    if (!name) continue;
    const cache = await caches.open(name);
    if (await cache.match(url.href)) continue;
    try {
      const response = await fetch(url.href, { credentials: "same-origin" });
      if (keepable(response)) await cache.put(url.href, response);
    } catch {
      // Kept on a later visit.
    }
  }
}

/** The network's answer when there is one (and it is a Studio page, not a redirect to sign in), kept for next time; else the kept one. */
async function studioPage(request, url) {
  const key = url.origin + url.pathname;
  try {
    const response = await fetch(request);
    if (keepable(response)) {
      const cache = await caches.open(SHELL);
      await cache.put(key, response.clone());
      await cache.put(url.origin + LAST_STUDIO, response.clone());
    }
    return response;
  } catch {
    const cache = await caches.open(SHELL);
    const kept = (await cache.match(key)) || (await cache.match(url.origin + LAST_STUDIO));
    if (kept) return kept;
    return new Response(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline · DLWAY</title>' +
        '<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;line-height:1.5">' +
        "<h1>You are offline</h1><p>DLWAY's Studio has not been opened on this device with a connection yet, so there is no copy to open now. " +
        "Connect once and open the Studio; after that it opens without a connection.</p></body>",
      { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
    );
  }
}

let putsSinceTrim = 0;

/** A kept copy, as an answer to this request. A worker script runs at the address its response names, and a kept copy names the address
 *  it was kept under: no fragment (Next starts its workers as turbopack-worker-….js#params=…, and the worker reads that fragment) and,
 *  for a copy found under its plain name, no query (/tfjs-worker.js?own=1). So for a worker the copy is answered as a new response,
 *  which runs at the address the page asked for. */
function asAnswer(request, kept) {
  const destination = request.destination;
  if (destination !== "worker" && destination !== "sharedworker" && !request.url.includes("#")) return kept;
  return new Response(kept.body, { status: kept.status, statusText: kept.statusText, headers: kept.headers });
}

/** A file whose name changes when its content does: the kept copy is used as it is. */
async function keptAsIs(request) {
  const cache = await caches.open(STATIC);
  const kept = await cache.match(request);
  if (kept) return asAnswer(request, kept);
  const response = await fetch(request);
  if (keepable(response)) {
    await cache.put(request, response.clone()).catch(() => {});
    if (++putsSinceTrim >= 50) {
      putsSinceTrim = 0;
      void trim(STATIC, STATIC_LIMIT);
    }
  }
  return response;
}

/** How long a file with a fixed name may take from the network before the kept copy is used instead. */
const FIXED_NAME_WAIT_MS = 5000;

/** A file with a fixed name: from the network whenever there is one, because its content changes under the same name with each
 *  release (a kept worker script from an older release would run against this release's pages); the kept copy only when the network
 *  fails or is slow. The fresh copy is kept for next time either way. */
async function refreshedInBackground(event) {
  const request = event.request;
  const cache = await caches.open(FILES);
  const fresh = fetch(request)
    .then(async (response) => {
      if (keepable(response)) await cache.put(request, response.clone()).catch(() => {});
      return response;
    })
    .catch(() => null);
  event.waitUntil(fresh);
  // A worker script is started with a query that only tells it how to behave (/tfjs-worker.js?own=1); the file is the same, so a copy
  // kept under the plain name (Settings > Compute > Download everything) answers for it too.
  const keptCopy = () => cache.match(request).then((kept) => kept || cache.match(request, { ignoreSearch: true }));
  let timer;
  const slow = new Promise((resolve) => {
    timer = setTimeout(() => resolve("slow"), FIXED_NAME_WAIT_MS);
  });
  const first = await Promise.race([fresh, slow]);
  clearTimeout(timer);
  if (first && first !== "slow" && (first.ok || !(await keptCopy()))) return first;
  const kept = await keptCopy();
  if (kept) return asAnswer(request, kept);
  const response = first === "slow" ? await fresh : first;
  return response || Response.error();
}

async function trim(name, limit) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (const request of keys.slice(0, Math.max(0, keys.length - limit))) await cache.delete(request);
}
