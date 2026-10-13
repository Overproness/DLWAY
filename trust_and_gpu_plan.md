# Trust and the dedicated GPU, without an install

**Status:** Proposed plan, revised 10 October 2026. No application code is changed by this document.

**Written:** 9 October 2026. **Revised:** 10 October 2026 ([what changed](#2-what-changed-on-10-october)).

**Replaces, for now:** [explorer_gpu_training_plan.md](explorer_gpu_training_plan.md), the installable local runtime. It is deferred, not cancelled. DLWAY stays a no-install tool.

**Your instructions this plan follows:**

- An account stays required to open the Studio. Optional sign-up is not part of this plan.
- No downloadable or self-hostable build is planned.
- The pricing page is not touched by this plan.
- The split between open and hosted parts waits. This plan prepares for open source without deciding what goes public, or when.
- Licence: as open as possible, with the most freedom for users ([§6](#6-licence)).
- There is no company and none is planned. The privacy policy names the project and the person who runs it ([W6](#w6-the-privacy-policy)).
- In the GPU guide, the vendor's control panel is the second route ([W2](#w2-the-guided-gpu-switch)).

**Navigation:** [Summary](#1-summary) · [What changed](#2-what-changed-on-10-october) · [Where we are](#3-where-we-are) · [Workstreams](#4-workstreams) · [Order of work](#5-order-of-work) · [Licence](#6-licence) · [Testing](#7-testing) · [Risks](#8-risks) · [Decisions](#9-decisions-needed) · [Out of scope](#10-out-of-scope) · [Sources](#11-sources)

## 1. Summary

Two goals, nine workstreams.

1. **Training uses the dedicated GPU, with no install.** A guided, one-time browser switch (W2). The Studio notices it is training on an integrated GPU, gives steps for the user's own system, and checks after the restart that it worked, with a measured speed-up.
2. **Users can check, without trusting us, that their data stays on their device.**
   - **Make the claim true.** Analytics that match what the privacy page promises (W1), libraries served from our own site, and two quiet leaks closed (W3).
   - **Make it testable.** An offline-capable Studio (W4) and an automated network test in our own build (W5).
   - **Make it hold.** An accurate privacy policy with concrete commitments (W6), open-source preparation (W7), published build hashes (W8) and an independent audit (W9).

**One thing must be decided before anything else: analytics ([D12](#9-decisions-needed)).** The PostHog integration committed on 10 October sends Copilot and Research prompts and answers, and the files, code and data rows the Copilot's tools touch, to PostHog. It also identifies each signed-in user to PostHog by email and name, and it ignores the off switch in Settings. Four sentences on today's privacy page are untrue while it runs. [W1](#w1-analytics-that-match-the-promise) has the details and three ways forward.

**One principle decides what verification needs.** Our server can only receive what the code running in the browser sends it. If that browser code is public, and anyone can confirm that the site serves exactly that code, then "no data is uploaded" can be checked without seeing the server. So whatever is decided later about open and hosted parts, **the Studio's browser code must be public for the claim to be checkable.**

**What "it will stay this way" rests on, now that downloadable builds are out.** Three things: public source that anyone may build and run themselves (we do not package it), the change-notice commitment in the policy, and published build hashes.

## 2. What changed on 10 October

**Removed at your request:**

- Local mode, the Studio without an account. The login gate stays.
- Downloadable and self-hostable builds: the static zip, the container image, and installing from the browser.
- The pricing page changes. The page has since been switched off in the code (`/pricing` returns "not found"), so there is nothing left to change.

**Changed at your request:**

- GPU guide: Windows Settings first, the vendor's control panel second, the browser flag third.
- [D10](#9-decisions-needed): yes, Chrome and Edge may be set back to "Let Windows decide" for testing, and restored afterwards.
- [D11](#9-decisions-needed): the university's rules on licensing are not checked, by your choice for now.

**Already done since the first version, so no longer in the plan:**

- The contact addresses. Every page now reads them from [site.ts](lib/site.ts): info@dlway.org and support@dlway.org.
- The 100 MB CSV, the two `result` files and `docs/proposal/` are gitignored, untracked and committed. They are still in the older commits ([D2](#9-decisions-needed)).
- A list of allowed usage events, a Privacy card in Settings with an off switch, and a rewritten "Usage Data" section on the privacy page.
- `.env.example` exists.

**New in this revision:** [W1](#w1-analytics-that-match-the-promise), because of the second PostHog integration.

## 3. Where we are

Checked against the code on 10 October 2026.

| Area | Today | Code |
| --- | --- | --- |
| Analytics, first system | A list of seven allowed events (module opened, time in a module, click on a control, repeated clicks, two kinds of error, feedback sent). The browser posts them to our own `/api/analytics`, which drops anything not on the list, scrubs text again, and forwards to PostHog in the EU with no IP address, no location lookup and no person profile. A random id in `localStorage` stands for the browser. It honours the off switch in Settings, Do Not Track, Global Privacy Control and a list of excluded accounts. | [lib/analytics/](lib/analytics), [route.ts](app/api/analytics/route.ts), [PrivacyCard.tsx](components/studio/settings/PrivacyCard.tsx) |
| Analytics, second system (commit `ab513db`, 10 October) | PostHog's own script runs in the browser and talks to PostHog directly. Separately, the server sends every AI call to PostHog with its full input and output. Details in [W1](#w1-analytics-that-match-the-promise). | [instrumentation-client.ts](instrumentation-client.ts), [posthog-ai.ts](lib/posthog-ai.ts), [AuthProvider.tsx](components/auth/AuthProvider.tsx), [agent-loop.ts](lib/copilot/agent-loop.ts), [transport.ts](lib/ai/providers/transport.ts) |
| GPU detection | The TF.js worker asks WebGPU for the high-performance adapter. Chrome ignores that on Windows. [use-gpu-adapter.ts](hooks/use-gpu-adapter.ts) labels the adapter from its description, which Chrome often leaves empty, so the result is often "unknown". Its warning says "check your OS/driver GPU settings" with no steps and no check afterwards. The badge and the warning now live in the rebuilt Explorer. | [tfjs-worker.js](public/tfjs-worker.js), [ExplorerHeader.tsx](components/studio/explorer/ExplorerHeader.tsx), [ResourcesPane.tsx](components/studio/explorer/ResourcesPane.tsx) |
| Account | Required. `/studio` redirects to `/login` without a session cookie. The server keeps name, email, password hash, sign-in provider, 2FA method and secret, linked GitHub or Google identity, usage counters, an activity list, and Stripe ids. There is no "delete my account" route. | [proxy.ts](proxy.ts), [models.ts](lib/models.ts) |
| Features that use our server | Database connections; Kaggle; Hugging Face model search; the extensions marketplace; Copilot (chat, agent, web fetch, web search); AI provider test; Research analysis and arXiv search; the relay for public Jupyter servers; the contact and feedback forms; analytics; account settings. | callers of `/api/*` |
| Other sites contacted | **PostHog**, from the browser, plus scripts PostHog's library loads from its own servers (the CSP now allows them). **jsDelivr:** TF.js and its backends, TypeScript, Pyodide 0.26.4, sql.js, Monaco, d3, Leaflet, topojson and atlas files, and packages a user adds to a code step. **unpkg:** Prettier. **raw.githubusercontent.com:** sample datasets and a countries file. **CARTO:** map background tiles. **cors.isomorphic-git.org:** every git clone, pull and push, carrying the user's code and GitHub token. | `public/*.js`, [extension-engine.ts](lib/extension-engine.ts), `components/studio/dashboard/`, [samples.ts](lib/dataHub/samples.ts), [account-store.ts](lib/account-store.ts) |
| Already served from our own site | DuckDB-WASM, pdf.js and Tesseract, copied from `node_modules` by postinstall scripts into versioned `public/` folders. Fonts are downloaded at build time. | `scripts/postinstall-*.mjs` |
| Offline | No app-wide service worker. One opt-in worker caches Pyodide and PyPI files for Python steps, with a hash lock and a strict mode. Its scope is the whole site, so a second worker cannot sit beside it. | [dlway-python-cache-sw.js](public/dlway-python-cache-sw.js), [pythonOffline.ts](lib/pipelines/code/pythonOffline.ts) |
| Privacy page | The "Usage Data" and analytics paragraphs were rewritten for the first analytics system and are accurate for it. Still wrong: "Device Information" collection, a "cloud save feature" that does not exist, "DLWAY, Inc., Remote-first Company", "DLWAY Privacy Team", "employees, contractors, and agents", preference cookies, and promotional email. Still missing: what passes through our server (Copilot and Research prompts, database rows, Kaggle downloads, the Jupyter relay), the git relay, map tiles, and what the account record holds. | [app/privacy/page.tsx](app/privacy/page.tsx) |
| Repository | 1,851 tracked files, no LICENSE file, `"private": true`. `.env.local` was never committed. Two lock files (`package-lock.json`, `bun.lockb`), and the npm lock is stale against `node_modules`. The `*.txt` rule in `.gitignore` would hide licence files named `*.txt`. Internal QA notes are tracked. | |
| Dependency licences | 885 production packages when counted on 9 October, all permissive: 617 MIT, 159 Apache-2.0, 49 ISC, 35 BSD, a few CC0, 0BSD and Unlicense. `jszip` is "MIT or GPL-3.0" (we take MIT). sharp's server-side Windows binary bundles LGPL libvips, which we do not distribute. The PostHog packages added since need the same check. **Nothing found blocks a permissive licence.** | |
| Build reproducibility | `next.config.ts` puts the build's wall-clock time into the bundle, Next.js generates a random build id, and Vercel builds on its own machines. Two builds of the same commit differ, and nobody can tie the served files to a commit. | [next.config.ts](next.config.ts) |
| Next.js 16 | Nonce-based CSP forces every page to render dynamically, so the HTML differs per request. Next has experimental Subresource Integrity (`experimental.sri`), which stamps hashes on script tags at build time. | `node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md` |

## 4. Workstreams

### W1. Analytics that match the promise

**Goal:** what DLWAY collects is exactly what the privacy page says it collects, and the off switch switches all of it off.

**What the second system sends today.** Each point was read from the code:

- **Copilot conversations, from the server.**
  - Every Copilot agent call goes through PostHog's wrapper for the Anthropic client, with `privacyMode: false`. PostHog receives the system prompt, every message and every answer, tied to the user's account id.
  - A Copilot conversation carries whatever the agent read: the user's files, code and tool results.
- **Research and chat calls, from the server.** `generateStructured` now sends the whole request body and the model's answer to PostHog, tied to the account id. For Research that is the text of the user's papers; for chat it is the conversation.
- **Copilot tool calls, from the browser.** Each tool call is sent as an `$ai_span` with the tool's input and its result. Those are the files it read or wrote, the code it ran and the rows it looked at.
- **Who the user is.** After sign-in the browser calls `posthog.identify` with the account id, email and name.
- **Clicks and pages, straight to PostHog.**
  - PostHog's script is started with its defaults, plus exception capture. In the installed version the defaults are: autocapture on, click text not masked, pageviews on, session recording allowed if it is switched on in the PostHog project, and Do Not Track not respected. The dated preset the code uses (`2026-01-30`) changes none of these.
  - In a data tool, the text of a clicked element is often a dataset name, a file name or a cell value.
  - Because the browser talks to PostHog directly, PostHog sees the user's IP address.
- **None of it consults** the off switch in Settings, Do Not Track, Global Privacy Control or the excluded-accounts list.

Two things are fine:

- API keys are not captured: they travel in request headers, which are not sent.
- The server's sign-in log lines (method, 2FA yes or no) carry no email.

**Sentences on the privacy page that are untrue while this runs:**

1. "We never record your files, datasets, code, prompts, API keys or anything you type into a field."
2. "Usage events pass through our own server to PostHog … without your IP address or any account details."
3. "Usage events are tied to a random identifier kept in your browser, not to your name or email address."
4. "… nothing is sent when you turn analytics off", and the sentence after it about Do Not Track and Global Privacy Control.

**Three ways forward ([D12](#9-decisions-needed)).**

| Option | What it means | What can be promised |
| --- | --- | --- |
| **1. Numbers, not content (recommended)** | Keep AI observability, but send only the model, token counts, latency, the tool's name and whether it failed. No prompts, answers, tool inputs or results. Drop PostHog's browser script and send its few named events (signed in, signed up, project created, opened, deleted) through the existing allowed-events route. Everything obeys the one off switch. | Everything the privacy page says today |
| **2. Content, but only by choice** | As option 1, plus a separate switch, off by default: "Share my Copilot conversations to help improve DLWAY". Only then are prompts and answers sent. | The same, with one clearly named exception |
| **3. Keep it as it is** | Rewrite the privacy page and this plan to say that prompts, tool data, email and name go to PostHog. | "Your data stays on your device" can no longer be said for anyone using Copilot or Research |

**The work, for option 1:**

- `privacyMode: true` on the server's PostHog client.
- `captureAIGeneration` stops sending `input` and `output`.
- `$ai_span` keeps the tool name, the latency and the error flag only.
- AI events use the random browser id, not the account id. If per-account usage is wanted instead, the privacy page says so.
- `instrumentation-client.ts` and the `posthog-js` calls go. Their named events are added to [events.ts](lib/analytics/events.ts), and errors go through the existing scrubbed `client_error` event.
- The PostHog entry in the CSP's `script-src` goes, so no script from another site runs in the Studio. That is also a condition for [W8](#w8-published-build-hashes).
- The browser tells the server when analytics is off, and the server then skips AI capture for that request.
- If the PostHog keys are set on the live site, the content already sent sits in PostHog. Deleting it there is a step for you, in PostHog's own settings.

**Done when** the network test ([W5](#w5-network-inventory-and-the-network-test)) shows no request to PostHog from the browser, and a test proves an AI event carries no prompt, answer or tool data.

### W2. The guided GPU switch

**Goal:** a user on a laptop with two GPUs gets training onto the dedicated one in about two minutes, without guesswork, and sees proof that it worked.

**Detect.**

- Read two signals, in the TF.js worker and on the page:
  - the WebGPU adapter's `info` (`vendor`, `architecture`);
  - the WebGL `UNMASKED_RENDERER_WEBGL` string, which in Chrome names the GPU in full ("ANGLE (Intel, Intel(R) UHD Graphics …)").
- Classify by vendor and model, not by description alone:
  - NVIDIA counts as dedicated;
  - Intel UHD and Iris count as integrated, and so does plain "Intel Arc Graphics", which is the integrated GPU in Core Ultra laptops; Intel Arc with an A- or B-series model number (A770, B580) counts as dedicated;
  - AMD "Radeon(TM) Graphics" and the 600M–800M series count as integrated, while Radeon RX counts as dedicated;
  - SwiftShader or a fallback adapter counts as software.
- The browser cannot see a second GPU, so the Studio never claims the computer has one. The wording is "If this computer has an NVIDIA or AMD graphics card…".

**Where it appears.**

- The GPU badge in the Explorer header becomes a button.
- The warning line in the Explorer's Resources pane opens the guide instead of giving general advice.
- The Model Builder's Resources panel gets a line before training.
- On the first TF.js run on an integrated or software adapter, a one-time notice appears: "Training on Intel UHD Graphics. Use your graphics card instead? About 2 minutes."
- A permanent *GPU* card in Settings.
- "Don't show again" is remembered per device.

**The steps, tailored to the user's system.**

- The OS and Windows version come from `navigator.userAgentData.getHighEntropyValues(["platformVersion"])`: a major version of 13 or more means Windows 11. The browser comes from the user-agent brands.
- **Route 1, recommended: Windows Settings → System → Display → Graphics.** Pick the browser (or *Add desktop app* and browse to it) and set it to *High performance*. It works for NVIDIA, AMD and Intel alike. The guide shows the browser's usual install path to look for.
- **Route 2: the graphics card's own control panel.**
  - NVIDIA Control Panel → *Manage 3D settings* → *Program settings* → add the browser → *High-performance NVIDIA processor*. AMD Software's equivalent where it still exists. The guide shows the panel that matches the detected vendor.
  - One thing the guide says plainly here: since Windows 10 version 20H1, NVIDIA's own documentation says Windows' choice for an app overrides the panel's. So this route only takes effect when Windows has no preference of its own for the browser.
  - If the check afterwards still shows the integrated GPU, the guide says why and offers route 1 or route 3.
- **Route 3, Chrome and Edge: the force-high-performance-gpu flag.** A copy button for `chrome://flags/#force-high-performance-gpu` (pages cannot open `chrome://` links), then *Enabled*, then *Relaunch*. Edge's `edge://` form is confirmed during testing.
- Every route ends with "Restart the browser completely", including background windows, and a note that the browser will now use more battery. A matching *Undo* section explains how to switch back.

**Check afterwards.**

- The guide writes its state to `localStorage` before the restart.
- On the next load it re-reads the adapter and shows either "✓ Training now uses NVIDIA GeForce RTX 3050" or "Still on Intel UHD — try the next route".
- A two-second WebGPU matrix-multiply benchmark runs before the switch and after it, so the result is a measured number ("3.1× faster"), not a promise.

**Other systems.**

- macOS: Chrome's limitation is documented as Windows-only. Apple Silicon has one GPU, so no guide is needed.
- Linux hybrid laptops: launching the browser with PRIME offload (`prime-run`, `DRI_PRIME=1`). Shown only after it has been verified on a real machine.
- Firefox on Windows (WebGPU since 141) uses the same Windows setting.

**Done when** the whole flow works on this laptop in Chrome, Edge and Firefox. For the test, the browsers are set back to "Let Windows decide" and restored afterwards (agreed, [D10](#9-decisions-needed)). The exact Windows 10 and 11 wording is checked against screenshots, and the speed-up is recorded.

### W3. Our own copies of libraries, and two leaks closed

**Goal:** the core Studio contacts only DLWAY's own site. Any other host is contacted only by a feature the user starts, and the feature says so.

**Libraries served from our own site.** Each one gets the existing pattern: a postinstall copy from `node_modules` into `public/<lib>/<version>/`, a version-hashed path, immutable caching, the library's licence file copied alongside it, and `.gitignore` for the output.

| Library | Today | Plan |
| --- | --- | --- |
| TF.js 4.22.0 plus WebGPU and WASM backends | jsDelivr | Serve from our site. The backend packages are added with the safe lock-only procedure (see the npm hazard note). |
| TypeScript (compiling TS in the worker) | jsDelivr 5.4.5 | Serve the installed version (≈9 MB, fetched only when a `.ts` file runs) |
| Pyodide 0.26.4 | jsDelivr | Serve the core plus the packages the Studio loads itself. Size measured first ([D6](#9-decisions-needed)). Packages a user installs with `pip` stay online and are labelled as such. |
| Monaco | jsDelivr, through the loader's default | `loader.config({ paths: { vs: "/monaco/<v>/vs" } })` |
| sql.js | jsDelivr | Serve from `node_modules` |
| Prettier | unpkg | Add as a dependency and serve `standalone` |
| d3, topojson, Leaflet (+ heat), world and US atlases | jsDelivr | Serve from our site. The sandboxed chart frame gets them from our origin. |
| Sample datasets, countries file | raw.githubusercontent.com | Ship the small files in `public/samples/` (licences checked) |

**Leak 1: git through a third party.**

*The problem (checked 9 October 2026).*

- Commit, branch, diff and history run entirely in the browser. Only clone, pull and push talk to a remote.
- Browsers cannot talk to GitHub's git endpoints directly. `github.com/<repo>.git/info/refs` answers, but sends no CORS permission header, so the browser refuses to give the reply to the page.
- The standard workaround is a relay that adds that header. DLWAY's default setting is `https://cors.isomorphic-git.org`, a free relay run by the isomorphic-git project. The library's own README recommends it only "for testing or small projects".
- Everything passes through the relay: which repository, the **access token** (sent as the password in the `Authorization` header), the code being pushed, and the code coming back. HTTPS stops people on the network reading it, but not the relay's operator. A token with the usual `repo` scope can read and write all of the user's private repositories.
- The default is silent: nothing in the Studio says that git traffic goes anywhere. The token itself is saved in plain text in `localStorage`.

*A relay on our own site is not the answer.*

- The token and the code would still pass through a server, and that server is what this plan is trying to give no one cause to trust.
- Vercel limits a function's request body to 4.5 MB. Pushing a project with a notebook, a model or a dataset would fail.

*The plan.* Four steps, in order:

1. **Stop the silent default (phase A, small).**
   - No relay is set by default.
   - The first clone, pull or push shows exactly what a relay sees, and asks the user to choose.
   - Users who already have the old default get a one-time notice.
   - Public repositories need no token, so a read-only clone sends the relay nothing secret.
2. **GitHub direct mode: no relay at all (recommended; a spike first).**
   - GitHub's REST API allows browser requests from any origin, including the `Authorization` header (tested 9 October 2026). The browser talks to `api.github.com` and the token goes only to GitHub.
   - Pull reads the repository's tree and its files through the API; push creates the files, tree and commit through the API.
   - Its limits:
     - GitHub only.
     - Many requests for a large repository, against a limit of 5,000 an hour for a signed-in token.
     - Care is needed so local and remote commit ids stay in step.
     - The one-request download route, the repository tarball, is not available: it redirects to `codeload.github.com`, which only allows the origin `render.githubusercontent.com`.
   - The spike answers three questions before anything is built: do commit ids survive a round trip, how long does a typical project take to pull, and which git operations cannot be done this way.
3. **Your own relay stays possible.** The setting remains for other hosts (GitLab, Bitbucket) and for people who want ordinary git behaviour. The docs give a short recipe for running the open-source relay on the user's own free Cloudflare or Vercel account, so the token only ever reaches their own server.
4. **Smaller tokens.** The setup guide walks through creating a fine-grained GitHub token limited to the one repository and to "Contents: read and write", instead of a classic token with access to everything.

Users who want none of this can open a project folder on disk and use their normal git program; the Explorer already supports that. See [D5](#9-decisions-needed).

**Leak 2: map tiles.**

- Map charts load background tiles from CARTO, which reveals the area being looked at.
- Default to an offline outline map drawn from the bundled `world-atlas` and `us-atlas`.
- Street tiles become an explicit per-chart choice: "Street map background (loads tiles from CARTO)".

**Stays online, by nature, and labelled:**

- Kaggle, Hugging Face and URL imports;
- npm packages in code steps and `pip` packages;
- AI providers;
- database connections;
- Jupyter servers;
- the contact and feedback forms;
- Transformers.js models fetched by Deployment demos;
- CDN links inside *exported* standalone pages. Those are the user's own files, and get an option to inline the library.

### W4. An offline-capable Studio

**Goal:** after a signed-in user has loaded the Studio once, it works with the network off. That gives anyone with an account a test that needs no trust in us.

- **One service worker, `/sw.js`, for the whole site.** The Python cache worker's logic moves into it as a module, with its hash lock, strict mode and `vm`-sandbox tests unchanged, because two workers cannot share the site's scope.
- **What is cached:**
  - the Studio document;
  - the `_next/static` files the Studio uses (listed from the build manifest);
  - the workers;
  - the libraries from W3.
- **Large optional parts** (Pyodide packages, TypeScript) are cached on first use, or ahead of time with *Make available offline*, which shows the measured download size first.
- **Navigation to `/studio/*`:** the network is tried first, and the cached document is used when offline. The cached document keeps the CSP header it was served with, so its nonce still matches.
- **Sign-in while offline.**
  - The session cannot be checked or renewed without the network.
  - The Studio opens from the cache in a browser that was signed in, and treats the session as "not confirmed" until the network returns.
  - Features that need our server wait. Local work carries on.
- **Updates:** a banner, "A new version of DLWAY is available — what changed", and the user decides when to switch. The interface is honest that browsers re-check the worker script themselves, so staying on a version is a convenience, not a guarantee.
- **Features that need the network** show an offline state instead of failing.
- **A kill switch:** `/sw.js` can be told to unregister itself and clear its caches, in case a bad release ships.

**Done when** the network test (W5) passes its offline journey: sign in, load once, cut the network, run every core journey.

### W5. Network inventory and the network test

**Goal:** no new destination, and no new kind of data, can appear without being declared, and every declaration is public.

- **The inventory.** `lib/privacy/networkInventory.ts` is one table with an entry per host and per server route. Each entry records:
  - the feature;
  - what is sent;
  - whether it passes through our server;
  - whether anything is stored, and for how long;
  - how consent is given (a deliberate action, or a setting).
- **Four things are built from it, so they cannot drift apart:**
  1. **A static check in CI** (`scripts/check-network-hosts.mjs`, beside `check-bundle-discipline.mjs`). It scans the source and the built output for absolute URLs and WebSocket targets, and fails on any host missing from the inventory. A check like this would have stopped the 10 October PostHog commit until the inventory and the privacy page were updated with it.
  2. **An egress test in CI.**
     - Playwright runs a signed-in Studio (mocked sign-in, as the existing smoke scripts do) with every request recorded, including requests from workers.
     - It runs the core journeys: create a project, import a CSV, transform it, train a model, run Python, build a dashboard, run a pipeline.
     - It fails on any request off our origin.
     - It fails on any call to our own server other than the session ones (status, token refresh, profile) and the allowed analytics events.
     - The bodies of those calls are checked for project content.
     - The journeys then run again offline after one warm load.
  3. **The privacy page's table** of online features ([W6](#w6-the-privacy-policy)).
  4. **An in-app *Network activity* view** (Settings → Privacy, beside the analytics switch). It lists each connection this session made, by feature. This is a convenience: a dishonest page could lie in its own panel, which is why the offline test and the browser's DevTools are the real proof, and the view says so.
- **"How to check this yourself"** steps on the privacy page: DevTools' Network tab, the offline test, and the build-hash check from W8.

### W6. The privacy policy

**Goal:** short, accurate, specific, and generated in part from the inventory. Every statement can be checked.

**Who is responsible.** There is no company, so the policy does not name one. It says that DLWAY is an independent project, names the person who runs it and the country they are in (still needed: [D7](#9-decisions-needed)), and gives info@dlway.org as the contact. "DLWAY, Inc., Remote-first Company", "DLWAY Privacy Team" and "employees, contractors, and agents" are deleted. Being an individual does not remove the obligations a privacy law places on whoever runs the service, which is why the policy names a person rather than a brand. This plan is not legal advice.

**Corrections to the current page:**

- Remove "Device Information", the "cloud save feature", preference cookies and promotional email, none of which exist.
- Say that an account is required and what it holds: name, email, password hash or the Google or GitHub identity, 2FA method and secret, and the usage counters and activity list on the account record.
- Add what passes through our server and what goes to other sites, from the inventory.
- Say how to have an account deleted. No delete route exists yet, so either one is added or the policy says "write to info@dlway.org" and someone does it by hand.

**Commitments** (drafted here; final wording needs the details above and a read by someone who knows the law where the users are):

1. Your datasets, files, code, notebooks, models and training results are processed and stored on your device, in your browser's storage or your project folder. DLWAY's server has no endpoint that accepts them for storage.
2. Usage analytics is limited to the published list of events. It never contains your content. It passes through our server without your IP address or account, and it is off when you switch it off or your browser sends Do Not Track or Global Privacy Control. *This is what the page says today; [W1](#w1-analytics-that-match-the-promise) makes it true again. Under option 2 or 3 of D12 this sentence changes.*
3. There is no advertising or session-recording code, and no script from another site runs in the Studio. The only cookies are the sign-in session cookies.
4. Every online feature is listed with what it sends, where to, whether it passes through our server, and what is kept. The table is generated from the code's own inventory.
5. What our server keeps:
   - the account record;
   - credentials you choose to save, encrypted: database connections, Kaggle and Hugging Face keys;
   - a log of database writes made through it;
   - server logs with request metadata, no request bodies, for a stated number of days. Phase A confirms what our logger and the host record.
6. We do not sell, rent or share data, and never use your data to train models. The one exception is a legal requirement, and we say how we handle those.
7. **Changes.**
   - Sending any new kind of data anywhere needs an inventory entry; CI enforces that.
   - The change is published with the policy's full history in the repository, with 30 days' notice before it applies to an existing feature.
   - It is off by default.
8. How to verify all of this yourself (W5, W8).

**Also:** the "Last updated" date is taken from the file's commit date, and a plain-language summary goes at the top.

### W7. Open-source preparation

**Goal:** the repository can be published the day you decide, without leaking anything. Publishing itself waits ([D1](#9-decisions-needed)).

- **Licence files:** `LICENSE-MIT`, `LICENSE-APACHE`, a README line, and `"license": "MIT OR Apache-2.0"` in `package.json` ([§6](#6-licence)). `THIRD_PARTY_NOTICES.md` is generated from the dependency inventory, plus the licences of the libraries served from our site. A `.gitignore` exception lets licence files named `*.txt` be committed.
- **Secret scan of the whole history** with gitleaks, and separately trufflehog. Any finding is rotated, not just deleted. The QA notes and live-test files are checked for account details.
- **History:**
  - The CSV, `result`, `result.pq` and `docs/proposal/` are untracked but still in the older commits.
  - Decide whether to publish the full history, rewritten with `git filter-repo`, or start a clean public repository from a snapshot ([D2](#9-decisions-needed)). Until then, nothing is pushed to a public place.
  - Pick one lock file and drop the other.
- **Internal material:** move the root `*_plan.md` files into `docs/plans/`; keep or remove the QA notes ([D2](#9-decisions-needed)).
- **The right to license:** not checked, by your choice for now ([D11](#9-decisions-needed)). A licence can only be granted by whoever owns the code, so this is worth one look before the day the code is published.
- **Contributor files:** `CONTRIBUTING.md` (Developer Certificate of Origin sign-off; contributions under the same dual licence), `CODE_OF_CONDUCT.md`, `SECURITY.md`, `/.well-known/security.txt`, and issue and PR templates. `.env.example` already exists.
- **A security pass on the server routes before the code is public:** rate limits, the SSRF guard, authentication on every route, and error messages that do not leak.
- **A name rule for forks** ([D9](#9-decisions-needed)). The code licence does not cover the DLWAY name. A short note lets forks do anything, while asking a *modified* build not to present itself as DLWAY, so nobody can ship a data-collecting copy under our name.
- **A lock file that can be trusted:**
  - Regenerate `package-lock.json` in a clean clone.
  - Check that `npm ci` reproduces a working tree; the tests and the browser smoke scripts pass.
  - Only then retire the local `node_modules` that runs ahead of the lock.

### W8. Published build hashes

**Goal:** anyone can confirm that the files dlway.org serves are exactly the files built from a given public commit.

**Two conditions first.** The hashes only cover files we serve. A script fetched from another site at run time is outside them. So PostHog's browser script (W1) and the jsDelivr libraries (W3) must be gone before the hashes mean what they say.

**A build anyone can reproduce:**

- the Node version pinned;
- `npm ci`;
- the build time set to the commit's timestamp, not the clock;
- `generateBuildId` returning the commit hash;
- the postinstall copies made deterministic.

A second, independent CI job rebuilds and compares. If byte-for-byte reproducibility cannot be reached with Turbopack, we fall back to *attested* builds (provenance without reproducibility) and say so.

**Build once in public CI, deploy that exact output.**

- GitHub Actions builds the tagged commit, deploys it with `vercel deploy --prebuilt`, and publishes `release-manifest.json`. The manifest lists the commit, the build id and the SHA-256 of every file served statically: `_next/static/**`, `public/**` and the libraries from W3.
- The manifest is signed with GitHub's build-provenance attestation (Sigstore), so `gh attestation verify` proves which workflow and commit produced it.
- The site serves the same manifest at `/.well-known/dlway-build.json`. Settings → About shows the commit, the manifest hash and a link to the CI run.

**The HTML document.**

- A per-request CSP nonce makes the Studio document differ every time, so it cannot be hashed.
- Phase E tests Next's experimental SRI: `integrity` on every script, and a hash-based CSP where the document can be static.
- Fallback: the verifier checks every script, worker and WASM file the document references, and that its inline scripts are only Next's data payload.

**Checking tools.**

1. **`node scripts/verify-deployment.mjs https://dlway.org`,** which anyone can run from a clone. It fetches the served manifest, compares it with the release's attested manifest, then downloads and hashes every listed file.
2. **Later, a small open-source browser extension.** It hashes what *this* browser actually executes and compares that with the published manifest. This is the model Meta's Code Verify uses for WhatsApp Web, and it is the only check that also catches a server sending one particular user different code.

**Gated on publishing ([D1](#9-decisions-needed)).** CI, the reproducibility work and the verify script can be built and tested privately first.

### W9. Independent audit

**Goal:** someone who is not us checks the claims and publishes what they find.

1. **Now, at no cost:**
   - a published threat model (`docs/security/threat-model.md`);
   - a self-audit report: the inventory, the CI network-test results, how each commitment is enforced;
   - `SECURITY.md` with a reporting address and response times.
2. **After the code is public:**
   - **Apply to OSTIF**, the Open Source Technology Improvement Fund, which arranges and funds audits for open-source projects. Its 2026 schedule is reported as full but open to new projects, through the Linux Foundation's crowdfunding application.
   - **Watch NLnet's new "Open Internet Stack" programmes** for funding. NGI Zero's review service no longer includes security audits.
3. **If there is budget:** a focused paid audit from Cure53, Radically Open Security or Trail of Bits. Scope:
   - the "nothing uploaded" claims;
   - the browser code's cross-site-scripting surface, which matters most for a tool that runs user code;
   - the server routes.

Findings and fixes are published either way ([D8](#9-decisions-needed)).

## 5. Order of work

| Phase | Work | Needs |
| --- | --- | --- |
| **A. Honest basics** | W1 analytics; W6 first version (the corrections, the responsible person, the online-features table written by hand); W2 GPU guide; W5 inventory file; the "no silent default relay" step of W3 | **D12**; D7 (name and country) |
| **B. Close the leaks** | W3 libraries from our own site, GitHub direct mode and map tiles; W5 static check and egress test in CI | D5, D6 |
| **C. Offline** | W4 service worker (merging the Python worker); offline journeys added to the W5 test | — |
| **D. Ready to publish** | W7 in full: licence files, notices, secret scan, history plan, contributor files, route security pass, trustworthy lock file | D2, D9 |
| **E. Publish and prove** | W8 build hashes, attestations and verify script | **D1** |
| **F. Outside eyes** | W9 audit; the verifying browser extension | D8 |

A, B and C make the product honest and testable now, whatever is decided about publishing. D and E turn "testable by someone who can read our private code" into "testable by anyone".

## 6. Licence

**Chosen, as you asked: MIT OR Apache-2.0, at the user's option.** The same dual licence is used across the Rust ecosystem and many other projects.

- **Why permissive and not AGPL.** The AGPL protects people who use someone else's modified, hosted copy, but it does that by restricting what everyone else may do with the code. You asked for the most freedom, so a permissive licence fits.
- **Why both licences.**
  - A user may take the code under whichever suits them.
  - MIT is the shortest, and works with GPL-2.0 projects.
  - Apache-2.0 adds an explicit patent licence from every contributor, protecting users against patent claims over the code.
  - Offering both gives everything either one gives.
- **Why not public-domain-style licences (0BSD, Unlicense, CC0).** They drop attribution and the patent licence. They also handle software patents poorly, and public-domain dedication is not recognised everywhere.
- **What the licence does not cover.**
  - The DLWAY name and logo ([D9](#9-decisions-needed)).
  - Third-party code keeps its own licences. All of it is compatible: see the dependency row in [§3](#3-where-we-are).

## 7. Testing

| Workstream | Tests |
| --- | --- |
| W1 | An AI event carries no prompt, answer, tool input or tool result (unit test on the payload builder, and a mutation test that fails if content is added back). No request leaves the browser for PostHog. With analytics off, the server captures nothing for that request. The new named events pass the allowed-events filter. |
| W2 | Unit tests for adapter classification (fixture strings from Chrome, Edge and Firefox on Intel, NVIDIA and AMD, including empty descriptions), OS and browser detection, the vendor-panel route matching the detected vendor, and resuming the guide after a restart. On this laptop in three browsers: the full flow and the benchmark. |
| W3 | The static host check finds no jsDelivr, unpkg or GitHub raw host in core code. The files we serve match their packages' hashes. No relay is set by default, and the notice appears before the first remote git action. The GitHub direct spike's three answers are written up. |
| W4 | Service worker unit tests, including the Python lock and strict-mode tests carried over unchanged. The update and kill-switch flows in the browser. The offline journeys, signed in. |
| W5 | The check catches a newly added host (mutation test). The egress test catches a planted request and planted project content in an allowed call. The privacy table and the inventory agree. |
| W8 | Two independent builds produce the same manifest. The verify script passes against a preview deployment and fails when one served file is altered. |

## 8. Risks

- **Analytics is undecided.** Until [D12](#9-decisions-needed) is answered, the plan's central claim cannot be made, and the privacy page is inaccurate for anyone using Copilot or Research.
- **Size and bandwidth.** Serving Pyodide and TypeScript ourselves makes deployments larger and moves traffic from jsDelivr onto our host. They are measured before committing to them (D6).
- **Next.js SRI is experimental,** and may not cover everything the Studio loads. The verifier's fallback covers that case.
- **Exact reproducibility may not be reachable** across machines. Attested builds are the fallback, and we say so publicly.
- **A broken service worker can trap users on a bad version.** The defences: versioned caches, the kill switch, and tests of the update path.
- **Publishing the code helps attackers read it as well.** The route security pass (W7) comes before publishing.
- **Commitments in a privacy policy are legal promises.** With no company, the person running DLWAY carries them personally. They need that person's name and country, and a read by someone who knows the law where the users are, before they go live.
- **GitHub direct mode may not cover everything git does** over the REST API, and is GitHub-only. The spike finds out before any build, and user-run relays remain for everything else.
- **The licence question is open.** If the university's rules turn out to give it a claim on the code, a licence granted without it could be challenged. It was set aside on purpose ([D11](#9-decisions-needed)).

## 9. Decisions needed

**Open:**

| # | Decision | Recommendation |
| --- | --- | --- |
| **D12** | **Analytics ([W1](#w1-analytics-that-match-the-promise)).** Option 1: numbers, not content. Option 2: content only by an opt-in switch. Option 3: keep it as it is and change what DLWAY promises. | Option 1 |
| D7 | The name to show as the person who runs DLWAY (your real name, or a handle if you prefer) and the country. Decided already: no company; contact info@dlway.org. | Your call |
| D5 | Git remotes ([W3](#w3-our-own-copies-of-libraries-and-two-leaks-closed)). Is GitHub the only remote that matters? If so, spike "GitHub direct" and keep user-run relays for other hosts. | Yes |
| D6 | Pyodide on our own site: the core plus the packages the Studio loads, or everything | Core plus loaded packages; the rest online and labelled |
| D1 | When to publish, and what (you said this waits). Whatever is chosen, the Studio's browser code must be public for W8 to mean anything. | Publish the whole repository after phase D, unless the hosted decision says otherwise |
| D2 | Publish the full git history (cleaned with `filter-repo`), or start a clean public repository from a snapshot. The untracked files are still in the older commits. Keep or remove the QA notes. | A clean snapshot; keep the plans, drop the QA notes |
| D8 | Audit route and budget | Free steps now, OSTIF once the code is public, a paid audit if funded |
| D9 | The name rule for forks | Forks are welcome; modified builds may not call themselves DLWAY |

**Settled or removed:**

| # | Outcome |
| --- | --- |
| D10 | **Yes** (10 October 2026). Chrome and Edge are set back to "Let Windows decide" while the GPU guide is tested, then restored. |
| D11 | **Set aside by you for now** (10 October 2026). Not checked. It comes back once, before publishing (D1). |
| D3 | Removed with the pricing work. The Stripe and waitlist code stays as it is. |
| D4 | Removed with local mode. Copilot stays behind sign-in. |

## 10. Out of scope

- Using the Studio without an account, and downloadable or self-hostable builds: removed on 10 October 2026.
- The pricing page: switched off in the code, and not part of this plan.
- The installable local runtime with PyTorch and TensorFlow ([explorer_gpu_training_plan.md](explorer_gpu_training_plan.md)), deferred.
- Python model authoring without an install (a Keras-compatible layer over TF.js), still an option to plan separately. TF.js itself has had no release since 4.22.0 in October 2024.
- Which parts of DLWAY are open and which are hosted (you said this waits), and any paid services.
- Accessibility and performance audits.

## 11. Sources

- Chrome, [WebGPU: Troubleshooting tips and fixes](https://developer.chrome.com/docs/web-platform/webgpu/troubleshooting-tips): Windows-specific limitations, the `force-high-performance-gpu` flag, the Windows Graphics setting.
- NVIDIA, [Setting the preferred graphics processor](https://www.nvidia.com/content/Control-Panel-Help/vLatest/en-us/mergedProjects/nv3d/Setting_the_preferred_graphics_processor.htm): since Windows 10 20H1, Windows' GPU assignment overrides the Control Panel's setting for that application.
- PostHog's browser library as installed (`posthog-js` 1.438.7): the documented defaults in `node_modules/@posthog/types/dist/posthog-config.d.ts` (`autocapture` true, `mask_all_text` false, `disable_session_recording` false, `respect_dnt` false, `opt_out_capturing_by_default` false, `capture_pageview` true). The integration itself: commit `ab513db`, 10 October 2026.
- Next.js 16 guides shipped in `node_modules/next/dist/docs/01-app/02-guides/`: `content-security-policy.md` (nonces force dynamic rendering; experimental SRI) and `progressive-web-apps.md`; and the `generateBuildId` reference.
- WhatsApp and Cloudflare's Code Verify, as reported by [The Register](https://www.theregister.com/2022/03/10/whatsapp_cloudflare_code/) and [The Hacker News](https://thehackernews.com/2022/03/heres-how-to-find-if-whatsapp-web-code.html).
- OSTIF, [2025 annual report](https://ostif.org/2025-annual-report/) and the Linux Foundation's [Add a project for security audit](https://docs.linuxfoundation.org/lfx/crowdfunding/apply-for-crowdfunding/add-a-project-for-security-audit).
- NLnet, [NGI Zero stock-taking and the new programmes](https://nlnet.nl/news/2026/20260612-NGIZero-stocktaking.html) and [NGI Zero review](https://nlnet.nl/NGI0/review/background/).
- Git relay checks, 9 October 2026: `curl` with an `Origin` header against `github.com/<repo>.git/info/refs` (no CORS header), `api.github.com` (`Access-Control-Allow-Origin: *`, and a preflight that allows `Authorization`) and the tarball's `codeload.github.com` redirect (allows only `https://render.githubusercontent.com`); the isomorphic-git README ("for testing or small projects"); Vercel, [FUNCTION_PAYLOAD_TOO_LARGE](https://vercel.com/docs/errors/FUNCTION_PAYLOAD_TOO_LARGE) (4.5 MB request body limit).
- Repository checks: dependency licences and hosts referenced by client code (9 October 2026); tracked files, server routes, the account model, the privacy page and the analytics code (10 October 2026); `npm view @tensorflow/tfjs` (latest 4.22.0, 21 October 2024).
