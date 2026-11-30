/* DLWAY offline copies: Python (kept when someone asks to keep it, Code step > Libraries) and the Studio's libraries (Settings > Packs).
 * Imported by the site's service worker, public/sw.js; each kind of copy is kept only while its cache exists.
 *
 * It answers requests for exactly three things — Pyodide's own files (the runtime, its standard library and the packages that ship
 * with it), the PyPI index page of a package, and the wheel files PyPI hosts — from a copy kept on this device, fetching and keeping
 * the copy the first time each is needed. Every other request is left alone: this worker never touches the app's own files (other than
 * the pinned library copies under /runtime-assets, when keeping is on), the network calls of anything else, or any other host.
 *
 * LOCKED RUNS. A step can lock the copy: the page records a SHA-256 of every kept file and checks them before the run. While such a
 * run is going the page tells this worker which kept files the lock covers ("strict"), and the worker then refuses — with a 403 —
 * any of the three kinds of request above for a file that isn't one of them, instead of fetching it. The strict state lives in Cache
 * Storage (not in this worker's memory, which the browser may discard between requests) and expires on its own, so a page that
 * crashed mid-run can't leave Python blocked for good.
 *
 * It keeps whatever the CDN sends the first time. Pyodide checks the hashes of the packages it ships with by itself; a wheel from
 * PyPI is not checked beyond the connection it came over, unless a lock covers it. */

const CACHE = "dlway-python-v1";
// The Studio's own libraries (TensorFlow.js, the TypeScript compiler, the code editor). The cache's existence is the switch: kept only when it was asked for
// (lib/net/runtimeOffline.ts), and filled as the libraries are used.
const RUNTIME_CACHE = "dlway-runtime-v1";
const RUNTIME = [
  /^https:\/\/cdn\.jsdelivr\.net\/npm\/@tensorflow\/tfjs(-backend-webgpu|-backend-wasm)?@4\.22\.0\/dist\//,
  /^https:\/\/cdn\.jsdelivr\.net\/npm\/typescript@5\.4\.5\/lib\//,
  /^https:\/\/cdn\.jsdelivr\.net\/npm\/monaco-editor@0\.55\.1\/min\/vs\//,
  // The same libraries when this site serves its own pinned copies of them (lib/net/ownCopies.ts).
  new RegExp("^" + ((self.location && self.location.origin) || "https://dlway.invalid").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/runtime-assets/cdn\\.jsdelivr\\.net/npm/(@tensorflow/tfjs(-backend-webgpu|-backend-wasm)?@4\\.22\\.0/dist|typescript@5\\.4\\.5/lib|monaco-editor@0\\.55\\.1/min/vs)/"),
];
const STATE_CACHE = "dlway-python-state-v1";
const STATE_KEY = "https://dlway.invalid/strict";
const KEPT = [
  /^https:\/\/cdn\.jsdelivr\.net\/pyodide\/v0\.26\.4\/full\//,
  // Pyodide's runtime when this site serves its own pinned copy (lib/net/ownCopies.ts); its packages still come from the CDN above.
  new RegExp("^" + ((self.location && self.location.origin) || "https://dlway.invalid").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/runtime-assets/cdn\\.jsdelivr\\.net/pyodide/v0\\.26\\.4/full/"),
  /^https:\/\/pypi\.org\/simple\//,
  /^https:\/\/files\.pythonhosted\.org\/packages\//,
];

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (RUNTIME.some((pattern) => pattern.test(request.url))) return event.respondWith(runtime(request));
  if (!KEPT.some((pattern) => pattern.test(request.url))) return;
  event.respondWith(answer(request));
});

/** A library of the Studio: from the kept copy; else fetched, and kept when keeping is on. Without keeping, the request goes on unchanged. */
async function runtime(request) {
  if (!(await caches.has(RUNTIME_CACHE))) return fetch(request);
  const cache = await caches.open(RUNTIME_CACHE);
  const kept = await cache.match(request.url);
  if (kept) return kept;
  const response = await fetch(new Request(request.url, { mode: "cors", credentials: "omit" }));
  if (response.ok) await cache.put(request.url, response.clone()).catch(() => {});
  return response;
}

// The page's messages: { type: "strict", id, keys: [cache keys the lock covers], until: ms timestamp } and { type: "strict-end", id }.
self.addEventListener("message", (event) => {
  const message = event.data || {};
  if (message.type === "strict" && typeof message.id === "string" && Array.isArray(message.keys) && typeof message.until === "number") {
    event.waitUntil(updateStrict((runs) => { runs[message.id] = { keys: message.keys.filter((k) => typeof k === "string"), until: message.until }; }).then(() => reply(event, { ok: true })));
  } else if (message.type === "strict-end" && typeof message.id === "string") {
    event.waitUntil(updateStrict((runs) => { delete runs[message.id]; }).then(() => reply(event, { ok: true })));
  }
});

function reply(event, body) {
  if (event.ports && event.ports[0]) event.ports[0].postMessage(body);
}

/** The runs that are locked right now, dropping any that expired. */
async function readStrict() {
  const cache = await caches.open(STATE_CACHE);
  const hit = await cache.match(STATE_KEY);
  let runs = {};
  if (hit) {
    try { runs = await hit.json(); } catch { runs = {}; }
  }
  const now = Date.now();
  for (const id of Object.keys(runs)) if (!(runs[id].until > now)) delete runs[id];
  return runs;
}

async function updateStrict(change) {
  const runs = await readStrict();
  change(runs);
  const cache = await caches.open(STATE_CACHE);
  if (Object.keys(runs).length === 0) await cache.delete(STATE_KEY);
  else await cache.put(STATE_KEY, new Response(JSON.stringify(runs), { headers: { "content-type": "application/json" } }));
}

/** The same page asked for as JSON and as HTML are two different files: the kind asked for is part of what is kept. */
function keyFor(request) {
  const accept = request.headers.get("accept");
  if (!accept || accept === "*/*") return request.url;
  return request.url + (request.url.includes("?") ? "&" : "?") + "__accept=" + encodeURIComponent(accept);
}

async function answer(request) {
  const key = keyFor(request);
  const strict = await readStrict();
  const locked = Object.keys(strict);
  if (locked.length > 0 && !locked.some((id) => strict[id].keys.includes(key))) {
    return new Response("Not in the lock: this Python step is locked to the files it was locked with, and " + request.url + " is not one of them.", { status: 403, statusText: "Not in the lock" });
  }
  // Keeping is on while the copy exists (made by "Keep for offline use", or by a pack). This worker is also the site's own worker
  // (public/sw.js imports it), so it is registered for people who never asked to keep Python: for them it only passes requests on.
  if (locked.length === 0 && !(await caches.has(CACHE))) return fetch(request);
  const cache = await caches.open(CACHE);
  const kept = await cache.match(key);
  if (kept) return kept;
  // A locked run only ever gets the files it was checked against: a file that has gone from the copy is not fetched in its place.
  if (locked.length > 0) return new Response("Not in the lock: " + request.url + " is covered by the lock but is no longer kept on this device.", { status: 403, statusText: "Not kept" });
  // Fetched with CORS (these hosts allow it) rather than as the opaque response a script load would otherwise get, so it can be kept whole.
  const response = await fetch(new Request(request, { mode: "cors", credentials: "omit" }));
  if (response.ok) await cache.put(key, response.clone()).catch(() => {});
  return response;
}
