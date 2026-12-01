# Trust, without an install

**Status:** In progress. Revised 30 November 2026 (twice); phases A to E are built and uncommitted, apart from the steps that need you ([status](#5-status-by-workstream)).

**Written:** 9 October 2026. **Revised:** 10 October and 30 November 2026 ([what changed](#2-what-changed-on-30-november)).

**Replaces, for now:** [explorer_gpu_training_plan.md](explorer_gpu_training_plan.md), the installable local runtime. It is deferred, not cancelled. DLWAY stays a no-install tool.

**Your instructions this plan follows:**

- An account stays required to open the Studio.
- No downloadable or self-hostable build is planned.
- The pricing page is not touched.
- When, and what, to publish waits ([D1](#9-decisions)).
- **Licence (changed 30 November):** fair-code, n8n-style. Free for non-commercial use, a commercial licence for businesses, shared forks stay public, enterprise code under its own licence in `ee/` ([§6](#6-licence)).
- **Privacy policy (changed 30 November):** names DLWAY and Pakistan, not a person. "DLWAY Privacy Team" stays. Every other statement checked against the code.
- **GPU guide (W2): deferred** (30 November).

**Navigation:** [Summary](#1-summary) · [What changed](#2-what-changed-on-30-november) · [Where we are](#3-where-we-are) · [Workstreams](#4-workstreams) · [Status](#5-status-by-workstream) · [Licence](#6-licence) · [Testing](#7-testing) · [Risks](#8-risks) · [Decisions](#9-decisions) · [Out of scope](#10-out-of-scope) · [Sources](#11-sources)

## 1. Summary

**One goal now: users can check, without trusting us, that their data stays on their device.** (The second goal, the guided GPU switch, is deferred.)

- **Make the claim true.** Analytics that send no content (done, W1). Libraries served from our own site, and the git relay and map tiles no longer silent (done, W3).
- **Make it testable.** A network inventory the build checks the code against, a privacy page drawn from it, and a "Connections this session" list (done, W5). An offline-capable Studio (W4) and an egress test (W5) are still to come.
- **Make it hold.** An accurate privacy policy with account deletion (done, W6), licence and contributor files (done, W7), build manifests and a verifier (built, not yet run in CI, W8), a threat model and self-audit (done, W9).

**The principle is unchanged by the new licence.** Our server can only receive what the code running in the browser sends it. If that code is public and anyone can confirm the site serves exactly that code, "no data is uploaded" can be checked without seeing the server. Source-available is enough for this; it does not need an OSI open-source licence.

## 2. What changed on 30 November

**Analytics (D12) is settled by what you built.** The PostHog integration of 10 October was removed on 11 October (commit `7cc0a763`). In its place DLWAY has its own analytics:

- Events go only to `/api/analytics`, pass a fixed allowlist (`lib/analytics/events.ts`), are scrubbed in the browser and again on the server, and are stored as counts in DLWAY's own database (`dlway_analytics`), under keyed hashes of a random browser id. No IP address, user-agent text or account id is stored with an event. Records expire on their own (90 days to 13 months).
- Separately, the server counts accounts active per day and where sign-ups came from, under a keyed hash of the account id, never joined to the events.
- The off switch, Do Not Track and Global Privacy Control are honoured in the browser; excluded and admin accounts are dropped on the server; industry and offline AI policies switch analytics off.
- Nothing goes to an analytics company, and PostHog is gone from the CSP and `package.json`.

What that does to this plan:

- **W1 is done**, except one step for you: delete the PostHog project that received data on 10–11 October, in PostHog's own settings.
- **The privacy page's four untrue sentences are gone**: the analytics section is accurate for the new system (rewritten again on 30 November with the rest of the page).
- **W8's first condition is met:** no script from another site is loaded into the page for analytics.
- **AI numbers are back, without content (added later on 30 November):** two allowed events, `ai_call` (feature, provider, model, the tokens the provider reported, seconds, success) and `ai_tool` (agent, tool name, seconds, success). They go through the same browser pipeline, so the off switch, Do Not Track, Global Privacy Control and the excluded accounts apply. The server adds them up per day; the admin panel has an **AI** page and a CSV export. Measured in the Copilot agent (each model request and each tool), Copilot chat, the Studio Agent (each planning turn and each capability it runs), Research analysis and page reading, and inline completion.

**The licence changed** from MIT OR Apache-2.0 to a fair-code model ([§6](#6-licence)). Effects on the plan:

- W7 is "source-available preparation", not open-source preparation. Contributions need a **Contributor License Agreement** (not a DCO sign-off), so DLWAY can offer them under all three licences.
- D9 (a name rule for forks) is settled inside the licence itself.
- W9's free audit routes (OSTIF, NLnet) fund OSI open-source projects; DLWAY probably no longer qualifies. A paid audit, or a review by researchers invited under the security policy, are the routes left.

**The privacy policy** names DLWAY and Pakistan (D7 settled), keeps "DLWAY Privacy Team", and every other statement was checked against the code ([W6](#w6-the-privacy-policy)).

**The GPU guide (W2) is deferred.** Its design is kept in [§4](#w2-the-guided-gpu-switch-deferred) for when it comes back.

**The codebase moved on since 10 October**, and the plan uses what is now there: an installation mirror for runtime libraries (`NEXT_PUBLIC_STUDIO_RUNTIME_ASSET_BASE`, built for industry installations), a "keep libraries offline" cache (M14), cloud buckets that the browser talks to directly, industry and offline AI policies, an admin panel for the analytics, and self-hosted fonts.

## 3. Where we are

Checked against the code on 30 November 2026.

| Area | Today | Code |
| --- | --- | --- |
| Analytics | DLWAY's own, described above. | [lib/analytics/](lib/analytics), [route.ts](app/api/analytics/route.ts) |
| Runtime libraries | 12 libraries (TF.js and its WebGPU and WASM backends, TypeScript 5.4.5, Monaco 0.55.1, sql.js, Prettier, d3, topojson-client, Leaflet, leaflet.heat, world-atlas): 156 files served from `/runtime-assets/`, each pinned by SHA-256. Still from CDNs, on demand: Pyodide and its packages, PyPI, packages added to JS code steps, Transformers.js, ONNX Runtime, WebLLM, OCR language data other than English. | [ownCopies.json](lib/net/ownCopies.json), [runtime-assets.mjs](scripts/runtime-assets.mjs) |
| Git | No relay by default. The first clone, pull or push through a relay asks first, naming the relay and what it sees. | [git-relay.ts](lib/git-relay.ts) |
| Map tiles | The Azure Map chart draws an outline map served by DLWAY by default; CARTO street tiles only when chosen per chart. | [render.ts](components/studio/dashboard/chartGenerators/azure-maps/render.ts) |
| Network inventory | 64 hosts named in the source and 64 server routes, all declared; the build and CI fail on an undeclared one. | [networkInventory.json](lib/privacy/networkInventory.json), [check-network-hosts.mjs](scripts/check-network-hosts.mjs) |
| Privacy page | Rewritten: on-device data, the account record, online features (from the inventory), what passes through our server, analytics, email and logs, every cookie, sharing, security, rights, commitments, how to check. | [app/privacy/page.tsx](app/privacy/page.tsx) |
| Account deletion | Settings → Profile → Delete account, or by email. | [deleteAccount.ts](lib/account/deleteAccount.ts), [route.ts](app/api/user/delete/route.ts) |
| Licence | `LICENSE.md` (DLWAY Community License), `ee/LICENSE.md` (Enterprise), `CLA.md`, `docs/licensing.md`. | |
| Build identity | Build id and build time come from the commit; a manifest of every static file and a verifier exist; the release workflow is written and switched off for now. | [next.config.ts](next.config.ts), [release.yml](.github/workflows/release.yml) |
| Offline | Unchanged: no app-wide service worker. The Python and library cache worker now also keeps the own copies. | [dlway-python-cache-sw.js](public/dlway-python-cache-sw.js) |
| Dependency licences | 892 production packages, all permissive or with a permissive option. | [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) |

## 4. Workstreams

### W1. Analytics that match the promise — done

See [§2](#2-what-changed-on-30-november), including the AI numbers. Left: delete the October PostHog data in PostHog (you).

### W2. The guided GPU switch — deferred

Kept for when it returns. Detect the GPU from the WebGPU adapter's `info` and the WebGL `UNMASKED_RENDERER_WEBGL` string, classified by vendor and model (NVIDIA and Radeon RX dedicated; Intel UHD, Iris and plain "Arc Graphics", and AMD "Radeon(TM) Graphics" and 600M–800M integrated; SwiftShader software). Never claim the computer has a second GPU. Offer the steps from the Explorer badge, the Resources pane, the Model Builder, a one-time notice and a Settings card: Windows Settings → Graphics first, the vendor's control panel second (Windows' choice overrides it since 20H1), the `force-high-performance-gpu` flag third. Confirm after the restart, with a two-second matrix-multiply benchmark before and after. D10 (Chrome and Edge reset to "Let Windows decide" for testing) still stands.

### W3. Our own copies of libraries, and two leaks closed

- **Libraries — done for the core Studio.** `lib/net/ownCopies.json` pins each file by SHA-256; `scripts/runtime-assets.mjs` (postinstall) copies it from `node_modules` when the installed file matches, else downloads and checks it, and refuses a mismatch. `next.config.ts` turns the copies on only when all are in place (`DLWAY_REQUIRE_OWN_COPIES=1` makes a missing one a build error). `runtimeAssetUrl` and the workers rewrite only the pinned CDN addresses; the chart frame's libraries are pinned to exact versions (they floated before); Monaco is pointed at the copy; the CSP no longer allows jsDelivr or Google Fonts for styles and fonts when the copies are on. Size: 31 MB under `public/runtime-assets/`.
- **Python's runtime too (D6, decided 30 November):** Pyodide 0.26.4's runtime, standard library and lock file (13.8 MB) are served from this site. Its lock file is rewritten so each package's file name is its absolute jsDelivr address: packages still come from jsDelivr (no 300 MB of wheels on our host), and Pyodide checks each one against the SHA-256 in the lock file we pin. Before, the lock file itself came from the CDN, so a changed CDN could change both a package and its expected hash.
- **Left:** the Titanic sample, which still downloads from GitHub because the seaborn-data repository states no licence.
- **Leak 1, git relay — phase A done.** No relay by default; a dialog before the first clone, pull or push says which relay and what it sees (the repository, the token, every file); the answer is remembered per relay, so the old silent default asks once. Settings explains how to run your own relay and use a fine-grained token.
- **GitHub direct mode: not built (D5, decided 30 November).** Pulling and pushing through GitHub's REST API means one request per changed file and per tree, against a limit of 5,000 an hour, and rebuilding GitHub's commit objects byte for byte to keep commit ids in step (signed web commits included). It would be slower than a relay for any real project and work for GitHub only. A relay you run yourself (the Settings card says how) gives the same privacy with ordinary git behaviour and any host.
- **Leak 2, map tiles — done.** Outline map by default; "Street map (loads tiles from CARTO)" per chart.

### W4. An offline-capable Studio — done

- **One service worker for the site,** [public/sw.js](public/sw.js). It imports the Python and library keeping worker unchanged, so the two never replace each other; Python keeping now turns on only while its cache exists, because the worker is registered for everyone.
- **Off by default (your decision, 1 December).** It is switched on per browser in Settings → Compute → **Open the Studio without a connection** ([OfflineStudioCard.tsx](components/studio/settings/OfflineStudioCard.tsx)). Only then does the Studio register the worker as `/sw.js?app=1` ([lib/net/serviceWorker.ts](lib/net/serviceWorker.ts)) and keep the account marker; switching it off removes the Studio copy and the marker, and turns the worker back into one that keeps only Python or the libraries (or removes it when nothing else is kept). Available in production builds only. When switched on, the page asks the worker to keep the current Studio page and the files it already loaded, since they arrived before the worker was in charge.
- **What it keeps:** Studio pages (network first; the kept copy, with its own CSP header and nonce, when the network fails), Next's content-named build files and the libraries under `/runtime-assets`, `/duckdb`, `/pdfjs` and `/tesseract` (kept as they are), and the worker scripts and few fixed-name files (refreshed in the background). Never an `/api` request, another page or another site.
- **The session offline** ([lib/offlineSession.ts](lib/offlineSession.ts)), only when switched on: when the session check gets no answer at all, a browser that was signed in to the account within the last week opens the Studio with an "offline" banner and no access token, so everything that needs the server waits. Signing out, or the server ending the session, removes the marker. A 5xx error page is now read as the server answering, not as being offline.
- **Ways out:** `?sw=off` on a Studio address removes the worker and everything it kept; setting `OFF = true` in `public/sw.js` and deploying does the same for every browser. On the development server the worker does only the keeping job.
- **Checked** in Edge against a production build, signed in (before it became opt-in; the egress test now switches it on first): after one visit with the network on, the Studio opened with the network cut, showed the project and its dataset, and trained a model. Python offline still needs "Keep for offline use" in a code step (its packages come from jsDelivr).

### W5. Network inventory and the network test

- **Done:** the inventory (`lib/privacy/networkInventory.json`): per host and per route, what is sent, browser or server, what is kept, and when. The static check (`npm run check:network-hosts`, in `prebuild` and CI) fails on an undeclared host or route; a test proves it catches a planted host and route. The privacy page's tables come from it. Settings → Privacy → "Connections this session" lists the sites the page contacted, matched to the inventory, and says plainly that the developer tools are the real check.
- **Done: the egress test,** [scripts/egress-smoke.mjs](scripts/egress-smoke.mjs) (`npm run test:egress` against a production build, with a test account in the environment). It signs in for real; creates a project; imports a CSV carrying a unique marker; trains a model; runs Python with numpy; opens every module; then cuts the network and opens, reads and trains again. It records every request (pages, workers, service worker) and fails on an undeclared host, on a server route outside the session's own, or on the marker appearing in any request. **Result on 30 November: passed.** 1,002 requests; the only other host was cdn.jsdelivr.net (2 requests, the numpy wheel); no unexpected server route; the marker never left the browser.

### W6. The privacy policy — done, needs a legal read

Names DLWAY and Pakistan; keeps "DLWAY Privacy Team". Checked against the code:

- **Removed, because untrue:** "DLWAY, Inc., Remote-first Company"; a "cloud save feature" (no server route stores project files); preference cookies (preferences are in local storage, and the sidebar cookie component is unused); promotional email (only sign-in codes and reset links are sent); "employees, contractors, and agents".
- **Corrected:** device information. Analytics does record the kind of device and the browser and operating system names, and a bug report can include the user-agent text; no hardware model is collected.
- **Added:** what stays on the device; the account record field by field (`lib/models.ts`), including the usage and activity fields the server does not fill; server-side settings (database connections, saved keys, AI preferences, usage counts, approvals); what passes through the server, route by route; email and server logs (the logs do record email recipients and subject lines); every cookie by name; service providers; account deletion; commitments; how to check.
- **Account deletion is self-service:** confirm with the email and, if set, the password. It removes sessions, reset tokens, database connections and their write log, saved keys, AI settings, approvals, usage counts, membership, the analytics records under the account's key, the account (last), and the Firebase record of a Google sign-in. It refuses while a subscription runs or the account owns an organisation.

### W7. Source-available preparation

- **Done:** licence files ([§6](#6-licence)), `CLA.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `/.well-known/security.txt`, issue and pull-request templates, `"license": "SEE LICENSE IN LICENSE.md"`, `.gitignore` exceptions for licence files and `security.txt`, `THIRD_PARTY_NOTICES.md` and a full notices file served at `/third-party-notices.txt` (generated before each build).
- **Done:** a pattern scan of all 1,030 commits for secrets: 12 matches, all placeholders or test fixtures; `.env.local` was never committed ([self-audit](docs/security/self-audit.md)).
- **Left:** gitleaks or trufflehog before publishing; the history decision (D2); one lock file regenerated in a clean clone; a security pass on the server routes; the university's rights (D11).

### W8. Published build hashes

- **Done:** the build id is the commit and the build time is the commit's time (`SOURCE_DATE_EPOCH`); `scripts/release-manifest.mjs` hashes every static file under its served path; `scripts/verify-deployment.mjs` compares a live site with its manifest (and optionally a release's), and a test shows it catches one altered file; `.github/workflows/release.yml` builds once, attests the manifest with GitHub's build provenance, attaches it to the release, deploys exactly that build with `vercel deploy --prebuilt`, and rebuilds independently to compare.
- **Switched off by you on 1 December:** the release workflow is kept, commented out, at [.github/disabled-workflows/release.yml](.github/disabled-workflows/release.yml) (outside `.github/workflows`, so GitHub does not show it as a broken workflow); its header says how to switch it back on. Vercel goes on building and deploying as before. The build id and build time from the commit, and the manifest and verify scripts, stay; they do nothing on their own.
- **Left, for when it is switched on:** add the Vercel secrets, run it once, then turn off Vercel's own Git deployments for production (D15); try Next's experimental SRI for the per-request pages; the verifying browser extension.

### W9. Independent audit

- **Done:** [docs/security/threat-model.md](docs/security/threat-model.md) and [docs/security/self-audit.md](docs/security/self-audit.md).
- **Left:** an outside audit (D8). OSTIF and NLnet are probably closed to a non-OSI licence.

## 5. Status by workstream

| Phase | Work | State |
| --- | --- | --- |
| A. Honest basics | W1; W6; W5 inventory; no silent git relay | Done (W6 needs a legal read; PostHog data deletion is yours) |
| B. Close the leaks | W3 libraries (Pyodide's runtime included) and map tiles; W5 static check | Done; GitHub direct mode decided against (D5) |
| C. Offline | W4; offline journeys in the egress test | Done, off by default and switched on per browser; checked signed in against a production build |
| D. Ready to publish | W7 | Mostly done; gitleaks, history (D2), lock file, route pass, D11 left |
| E. Publish and prove | W8 | Built; the release workflow is switched off for now (your decision, 1 December) |
| F. Outside eyes | W9 | Self-audit done; outside audit left (D8) |

The first part of the 30 November work was committed (`90d35f05`); the second part (AI numbers, Pyodide, offline Studio, egress test, the map and evaluation fixes) is uncommitted.

**Fixed along the way (30 November):** the Azure Map chart's "reading '_leaflet_pos'" error (Leaflet's zoom timers ran against a map the redraw had removed; checked by zooming with the wheel while resizing), and the model evaluation after training, which ran its hold-out helper with `new Function` on the page, which the production CSP refuses; it now uses the page-safe copy in `lib/portable/data/split.ts` (the egress test found it).

Earlier: Tests: 27 new tests, all passing; the full suite passes apart from four heavy tests that time out under load and pass when run alone. Checked in Edge against a dev server: TF.js trained on WebGPU, Monaco, the chart libraries and the outline map all loaded from `/runtime-assets/` with no request to any other host; the street option loaded CARTO tiles only when chosen; the privacy page rendered with 17 online features and 15 server routes.

## 6. Licence

**Chosen (30 November): a fair-code model, like n8n's.**

- **DLWAY Community License 1.0** ([LICENSE.md](LICENSE.md)) for everything not in `ee/`. Non-commercial users (personal, study, research, teaching, and charities, schools, universities, public research and government) may use, copy, change and share DLWAY. Commercial use, including internal use by a business, needs a commercial licence. Anyone who shares a fork, or runs it for others over a network, must keep its complete source public under the same licence; a private copy used only by its owner need not be published. Modified versions may not call themselves DLWAY.
- **DLWAY Enterprise License 1.0** ([ee/LICENSE.md](ee/LICENSE.md)) for files in `ee/` folders and `*.ee.*` files: readable and changeable for development and testing; production use needs an Enterprise Agreement. `ee/` is empty for now.
- **Contributor License Agreement** ([CLA.md](CLA.md)): contributors keep their copyright and grant DLWAY the right to offer their work under all three licences.

**Why not "non-commercial under MIT or Apache-2.0":** MIT and Apache-2.0 allow any use, including commercial, and cannot require forks to stay public. A dual licence built on them could not stop a business from using the MIT copy. The Community License gives non-commercial users the same freedoms and adds the two conditions. [docs/licensing.md](docs/licensing.md) explains this in plain words.

**Not decided:** whether companies may evaluate DLWAY for a limited time without a licence (PolyForm and n8n handle this differently), and which country's law governs the licences (D13).

## 7. Testing

| Workstream | Tests |
| --- | --- |
| W3 | `__tests__/net/ownCopies.test.ts`: address rewriting (and what is left alone), the manifest's pins, every library address the Studio names is pinned, the three workers' helpers are identical and honour `own=1`. `__tests__/lib/gitRelay.test.ts`: no default relay, ask-first, per-relay memory, address rules. The service worker tests still pass. |
| W5 | `__tests__/privacy/networkInventory.test.ts`: the repository passes; a planted host and route fail; every entry is complete; no host is contacted "always". |
| W6 | `__tests__/account/deleteAccount.test.ts`: confirmation rules, every store cleared, the account kept when anything failed, no regex injection through the id. |
| W8 | `__tests__/release/manifest.test.ts`: the manifest lists served files and not itself; the verifier passes on an exact site and fails on one altered file. |
| Still to write | The egress test (W5), the offline journeys (W4), two independent builds compared (W8, in the workflow). |

## 8. Risks

- **Legal texts written without a lawyer.** The Community and Enterprise licences, the CLA and the privacy policy's commitments (30 days' notice, deletion) are legal promises. They need a read by a lawyer who knows Pakistan's law and the law where users are, before the code is published or the policy is relied on.
- **Build-time downloads.** Installing now fetches about 30 MB from jsDelivr and unpkg (checked by hash). If a CDN is down during a deploy, the copies are incomplete and the site falls back to the CDN, unless `DLWAY_REQUIRE_OWN_COPIES=1` is set, which stops the build instead. Set it for production.
- **Monaco and the chart libraries now come from our host.** More traffic on our host; immutable caching keeps repeat visits cheap.
- **A broken service worker can trap users** (W4, when built).
- **Next.js SRI is experimental; exact reproducibility may not be reachable.** The attested manifest is the fallback.
- **Publishing helps attackers read the code too.** The route security pass comes before publishing.
- **The university's rights (D11)** were set aside; they matter before publishing under any licence.

## 9. Decisions

**Open:**

| # | Decision | Recommendation |
| --- | --- | --- |
| D13 | Have a lawyer read the two licences, the CLA and the privacy policy; choose the governing law; decide on an evaluation period for companies | Before publishing or relying on the policy |
| D15 | Turn off Vercel's own Git deployments for production, so the release workflow is the only deployer. Today Vercel builds each push on its own machines, where no one else can see what it built from; the workflow builds in GitHub Actions instead, records and signs the hash of every file, and uploads exactly that build. While Vercel's own deployments stay on, Vercel would replace that build on the next push. Steps: add `VERCEL_TOKEN`, `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` as repository secrets; run the Release workflow once (Actions tab, or push a `v*` tag) and check the site; then turn off production deployments from Git in the Vercel project (Settings → Git, or `"git": { "deploymentEnabled": { "main": false } }` in `vercel.json`). | Deferred by you on 1 December, together with the release workflow |
| D1 | When to publish, and what | After D2, D13 and the route pass |
| D2 | Publish the full history (cleaned) or a clean snapshot; keep or drop the QA notes | A clean snapshot; drop the QA notes |
| D8 | Outside audit route and budget | A focused paid audit when funded |
| D11 | The university's rights in the code | Check once, before publishing |

**Settled:**

| # | Outcome |
| --- | --- |
| D12 | Analytics: PostHog removed 11 October; DLWAY's own analytics, no content, own database. AI numbers (no content) added 30 November. |
| D5 | 30 November, left to me by you: no GitHub direct mode. Relays stay, asked for per relay, and you can run your own ([W3](#w3-our-own-copies-of-libraries-and-two-leaks-closed)). |
| D6 | 30 November, left to me by you: Pyodide's runtime and lock file from our site; its packages from jsDelivr, checked against the pinned lock. |
| D7 | The policy names DLWAY and Pakistan; contact info@dlway.org; "DLWAY Privacy Team" stays. |
| D9 | Folded into the Community License, section 7: forks are welcome; modified builds may not call themselves DLWAY. |
| D10 | Yes, for when W2 returns. |
| D3, D4 | Removed in October with the pricing work and local mode. |

## 10. Out of scope

- Using the Studio without an account, and downloadable or self-hostable builds.
- The pricing page.
- The GPU guide (W2), deferred on 30 November.
- The installable local runtime ([explorer_gpu_training_plan.md](explorer_gpu_training_plan.md)), deferred.
- Which parts of DLWAY become enterprise features (`ee/` exists, empty).

## 11. Sources

- The code, read on 30 November 2026: `lib/analytics/*`, `app/api/*`, `lib/models.ts`, `lib/ai/server-models.ts`, `proxy.ts`, `next.config.ts`, `lib/git-service.ts`, `lib/email.ts`; commit `7cc0a763` (PostHog removed, 11 October 2026).
- jsDelivr's package listing API (`data.jsdelivr.com/v1/packages/npm/<name>@<version>?structure=flat`), used to pin Monaco's 122 files.
- n8n's licensing model (Sustainable Use License and Enterprise License) and PolyForm Noncommercial, as references for the structure of the fair-code licences; the texts in this repository are DLWAY's own.
- Next.js 16 guides in `node_modules/next/dist/docs/`: `generateBuildId`, `headers` (path modifiers), `content-security-policy.md`.
- Earlier sources (October): Chrome's WebGPU troubleshooting page and NVIDIA's preferred-GPU page (W2); the isomorphic-git README on its public relay; Vercel's 4.5 MB function body limit; WhatsApp and Cloudflare's Code Verify.
