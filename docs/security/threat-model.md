# DLWAY threat model

**Written:** 30 November 2026. **Scope:** the hosted Studio at dlway.org, its server routes, and the claim that people's work stays on their device.

## What we protect

| Asset | Where it lives | Main risk |
| --- | --- | --- |
| Projects, datasets, code, models | The browser (IndexedDB, OPFS) or a folder on the person's computer | Being sent off the device without the person knowing |
| Keys kept in the browser (AI provider, GitHub token, cloud-bucket keys) | localStorage | Theft by script injected into the page; leaking through a relay |
| Account record and saved server-side credentials (database passwords, Kaggle and Hugging Face keys) | DLWAY's database, credentials encrypted | Database breach, a route that reveals another account's data |
| The integrity of the code the browser runs | Served by dlway.org | A changed build, a compromised CDN, a third-party script |

## Who might attack, and how

1. **Someone who wants other people's data** through the site: cross-site scripting in the Studio (it renders datasets, notebooks, Markdown, charts and model output), a server route without an ownership check, or a forged request from another origin.
2. **A compromised or curious third party in the delivery path:** a CDN serving a changed library, an analytics or tracking script, a git relay reading tokens, a map tile server learning locations.
3. **Malicious code a person runs on purpose** (a notebook, a pipeline step, a package): it runs with the page's or a worker's reach.
4. **DLWAY itself changing**: a release that starts collecting more than the privacy policy says, or a server sending one person different code.
5. **The server being abused**: the web-fetch, Jupyter and database relays as a way into internal networks (SSRF), or as free bandwidth.

## Controls in place

| Threat | Control | Where |
| --- | --- | --- |
| Script injection | Per-request nonce CSP with `strict-dynamic`, no `unsafe-eval` on pages, `object-src 'none'`, `frame-ancestors 'none'` | `proxy.ts` |
| Code a person runs | Runs in dedicated workers with their own CSP; the chart frame and the deployment preview are sandboxed, opaque-origin frames | `proxy.ts`, `public/*-worker.js`, `components/studio/dashboard/ChartArea.tsx` |
| Changed CDN libraries | The Studio's runtime libraries are served from dlway.org, each file pinned by SHA-256 and refused at install when it differs | `lib/net/ownCopies.json`, `scripts/runtime-assets.mjs` |
| Undeclared destinations | Every host named in the source and every server route must be in the network inventory; the build fails otherwise | `lib/privacy/networkInventory.json`, `scripts/check-network-hosts.mjs` |
| Analytics carrying content | Server-side allowlist of events and properties, text scrubbed in the browser and again on the server, no IP or account stored with events | `lib/analytics/events.ts`, `lib/analytics/sanitize.ts`, `app/api/analytics/route.ts` |
| Git relay reading tokens | No relay by default; the person is told what a relay sees and agrees to a specific relay before the first clone, pull or push | `lib/git-relay.ts` |
| Map tiles revealing location | Outline map served by DLWAY by default; street tiles only when chosen per chart | `components/studio/dashboard/chartGenerators/azure-maps/render.ts` |
| SSRF through server relays | SSRF guard on outgoing requests, redirects re-checked hop by hop | `lib/net/ssrf-guard.ts`, `lib/net/safe-fetch.ts` |
| Stolen sessions | Short-lived access tokens, rotating refresh tokens stored hashed, httpOnly cookies, optional two-factor sign-in | `app/api/auth/_lib.ts`, `lib/db-helpers.ts` |
| Server-side secrets | Saved credentials encrypted with a server key | `lib/crypto/` |
| A build that differs from the source | Build id and build time from the commit; a signed manifest of every static file; a script anyone can run to compare the live site with it (the release workflow that would sign and deploy it is switched off for now) | `next.config.ts`, `scripts/release-manifest.mjs`, `scripts/verify-deployment.mjs`, `.github/disabled-workflows/release.yml` |

## Known gaps

- **The release pipeline is switched off (1 December 2026).** It is kept, commented out, at `.github/disabled-workflows/release.yml`. Until it is switched on and production is deployed only by it (with Vercel's own Git deployments turned off), the live site cannot be tied to a commit.
- **Pages rendered per request are not covered by the manifest.** Their nonce changes every time. The manifest covers every script they load; Next's experimental script integrity (SRI) has not been tried.
- **A server could send one person different code.** Only a check inside each browser can catch that (a verifying browser extension, not built).
- **Python packages and in-browser AI models still come from CDNs** (Python packages from jsDelivr, models from Hugging Face). They are declared; Python's runtime and lock file are served by DLWAY and pinned, and Pyodide checks every package against that lock's hashes. Models are outside the build manifest.
- **The egress test is not in CI.** `scripts/egress-smoke.mjs` drives a signed-in production build, online and offline, and passed on 30 November; running it in CI needs a test account and a database for the build to talk to.
- **No independent audit yet.**
