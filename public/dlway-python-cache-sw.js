/* DLWAY offline Python. Registered only when someone asks to keep Python for offline use (Code step > Libraries).
 *
 * It answers requests for exactly three things — Pyodide's own files (the runtime, its standard library and the packages that ship
 * with it), the PyPI index page of a package, and the wheel files PyPI hosts — from a copy kept on this device, fetching and keeping
 * the copy the first time each is needed. Every other request is left alone: this worker never touches the app's own files, the
 * network calls of anything else, or any other host.
 *
 * It keeps whatever the CDN sends the first time. Pyodide checks the hashes of the packages it ships with by itself; a wheel from
 * PyPI is not checked beyond the connection it came over. */

const CACHE = "dlway-python-v1";
const KEPT = [
  /^https:\/\/cdn\.jsdelivr\.net\/pyodide\/v0\.26\.4\/full\//,
  /^https:\/\/pypi\.org\/simple\//,
  /^https:\/\/files\.pythonhosted\.org\/packages\//,
];

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || !KEPT.some((pattern) => pattern.test(request.url))) return;
  event.respondWith(answer(request));
});

/** The same page asked for as JSON and as HTML are two different files: the kind asked for is part of what is kept. */
function keyFor(request) {
  const accept = request.headers.get("accept");
  if (!accept || accept === "*/*") return request.url;
  return request.url + (request.url.includes("?") ? "&" : "?") + "__accept=" + encodeURIComponent(accept);
}

async function answer(request) {
  const cache = await caches.open(CACHE);
  const key = keyFor(request);
  const kept = await cache.match(key);
  if (kept) return kept;
  // Fetched with CORS (these hosts allow it) rather than as the opaque response a script load would otherwise get, so it can be kept whole.
  const response = await fetch(new Request(request, { mode: "cors", credentials: "omit" }));
  if (response.ok) await cache.put(key, response.clone()).catch(() => {});
  return response;
}
