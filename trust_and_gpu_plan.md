# Trust and the dedicated GPU, without an install

**Status:** Proposed plan. No application code is changed by this document.

**Written:** 9 October 2026.

**Replaces, for now:** [explorer_gpu_training_plan.md](explorer_gpu_training_plan.md), the installable local runtime. It is deferred, not cancelled: it stays the route to full PyTorch and TensorFlow if that is ever wanted. DLWAY stays a no-install tool.

**Your instructions this plan follows:**

- DLWAY stays free. Organisations that want specialised features contact us.
- The split between open and hosted parts waits. This plan prepares for open source without deciding what goes public, or when.
- Licence: as open as possible, with the most freedom for users. See [§5](#5-licence).
- The public contact address is **info@dlway.org**. Every other address in the code (`…@DLWΛY.dev`, `…@dlway.dev`) is wrong and gets replaced.
- There is no company and none is planned. The privacy policy names the project and the person who runs it, not an "Inc." ([W7](#w7-the-privacy-policy)).
- The 100 MB CSV, the two 42 MB `result` files and `docs/proposal/` are gitignored and untracked (done on 9 October 2026; the files stay on disk).

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [Workstreams](#3-workstreams) · [Order of work](#4-order-of-work) · [Licence](#5-licence) · [Testing](#6-testing) · [Risks](#7-risks) · [Decisions needed](#8-decisions-needed) · [Out of scope](#9-out-of-scope) · [Sources](#10-sources)

## 1. Summary

Two goals, eleven workstreams:

1. **Training uses the dedicated GPU, with no install.** A guided, one-time browser switch (W1). The Studio notices it is training on an integrated GPU, gives steps for the user's own system, and checks after the restart that it worked, with a measured speed-up.
2. **Users can check, without trusting us, that their data stays on their device.** Three parts:
   - **Make the claim true everywhere.** A local mode without an account (W2), libraries served from our own site (W4), and fixes for two quiet leaks (W4).
   - **Make it testable by anyone.** An offline-capable Studio (W5) and an automated network test in our own build (W6).
   - **Make it hold in the future.** Open-source preparation (W8), published build hashes (W9), and downloadable or self-hostable builds (W10). A privacy policy with concrete commitments (W7) and an independent audit (W11) sit on top. The pricing page changes to "free; organisations contact us" (W3).

**One principle decides what verification needs.** Our server can only receive what the code running in the browser sends it. If that browser code is public, and anyone can confirm that the site serves exactly that code, then "no data is uploaded" can be checked without seeing the server. So whatever is decided later about open and hosted parts, **the Studio's browser code must be public for the claim to be checkable.** Server code being private would not weaken it.

**The current privacy policy is wrong in both directions, and is fixed first.**

- It claims things that do not exist: analytics cookies, collection of usage and device data, sharing with "analytics and marketing" providers, and a "cloud save feature".
- It leaves out things that do happen: Copilot prompts and database rows pass through our server, and git traffic goes through a third-party proxy.
- Its contact address, `privacy@DLWΛY.dev`, contains a Greek letter, so it is not a working email address.

## 2. Where we are

| Area | Today | Code |
| --- | --- | --- |
| GPU detection | The TF.js worker asks WebGPU for the high-performance adapter. Chrome ignores that on Windows. [use-gpu-adapter.ts](hooks/use-gpu-adapter.ts) labels the adapter from its description, which Chrome often leaves empty, so the result is often "unknown". Its warning says "check your OS/driver GPU settings" with no steps and no check afterwards. On this laptop (RTX 3050 plus Intel UHD) Chrome and Edge were switched to the NVIDIA GPU by hand. | [tfjs-worker.js](public/tfjs-worker.js), [CodeEditor.tsx](components/studio/CodeEditor.tsx) (the GPU badge) |
| Account | `/studio` always redirects to `/login` without a session cookie ([proxy.ts](proxy.ts)). The Studio's own code already copes with being signed out: the account store treats a missing session as `user: null`. | [account-store.ts](lib/account-store.ts) |
| Features that need our server | Database connections (Data Hub, Dashboard, pipeline steps, Explorer); Kaggle (key, search, download, refresh step); Hugging Face model search in Fine-Tune; the extensions marketplace; Copilot (chat, agent, web fetch, web search); AI provider test and model list; Research analysis and arXiv search; the relay for public Jupyter servers; account settings and 2FA. | `components/`, `lib/` callers of `/api/studio/*` |
| Third-party hosts contacted | jsDelivr: TF.js and its WebGPU and WASM backends, TypeScript (to compile TS in the worker), Pyodide 0.26.4, sql.js, Monaco (the `@monaco-editor/react` default loader), d3, Leaflet, topojson and the atlas files for dashboard maps, packages a user adds to a code step. unpkg: Prettier for the formatter. raw.githubusercontent.com: seaborn sample datasets and a countries GeoJSON. CARTO: map background tiles. **cors.isomorphic-git.org: every git push and pull, carrying the user's code and GitHub token.** | `public/*.js`, `lib/extension-engine.ts`, `components/studio/dashboard/`, `lib/dataHub/samples.ts`, `lib/account-store.ts` (default `corsProxy`) |
| Already self-hosted | DuckDB-WASM, pdf.js and Tesseract are copied from `node_modules` by postinstall scripts into versioned `public/` folders. Fonts are downloaded at build time by `next/font`. | `scripts/postinstall-*.mjs`, [layout.tsx](app/layout.tsx) |
| Analytics | None. No analytics, tracking or session-recording library; the activity log is kept in `localStorage`. | [account-store.ts](lib/account-store.ts) |
| Offline | No app-wide service worker. One opt-in worker caches Pyodide and PyPI files for Python steps ("Keep Python for offline use"), with a hash lock and a strict mode. Its scope is the whole site, so a second worker cannot sit beside it. | [dlway-python-cache-sw.js](public/dlway-python-cache-sw.js), [pythonOffline.ts](lib/pipelines/code/pythonOffline.ts) |
| Privacy page | Boilerplate, last updated 20 February 2026, wrong in the ways listed in §1. It names "DLWΛY, Inc." and "Remote-first Company". Wrong addresses appear in four places: the privacy page (`privacy@` and `support@DLWΛY.dev`), the contact page (`hello@` and `support@DLWΛY.dev`), `CONTACT_EMAIL` in [site.ts](lib/site.ts) (`hello@dlway.dev`) and the fallback inbox in [email.ts](lib/email.ts), which is where contact-form messages go when `CONTACT_INBOX` is not set. | [app/privacy/page.tsx](app/privacy/page.tsx), [app/contact/page.tsx](app/contact/page.tsx) |
| Pricing page | Free, Pro (PKR 2,500) and Max (PKR 7,500) tiers with a waitlist. It lists features that do not exist: cloud T4/A100 GPUs, custom domains, an SLA, team collaboration. Plan limits in [plans.ts](lib/plans.ts) are only displayed, never enforced. Stripe checkout and webhook routes exist. | [app/pricing/page.tsx](app/pricing/page.tsx), `app/api/stripe/*`, [AccountSections.tsx](components/studio/settings/AccountSections.tsx) |
| Repository | 1,742 tracked files after the cleanup below, 365 commits, no LICENSE file, `"private": true`. `.env.local` was never committed. **Gitignored and untracked on 9 October 2026:** the ~100 MB CSV (`tests/datasets/Human_Procrastination_Dataset_ABS.csv`), the two 42 MB copies of one file (`result`, `result.pq`) and the final-year-project proposal (`docs/proposal/`). Nothing in the tests or the app reads them; only local QA scripts used the CSV. **They are still in the 365 commits of history,** so they would be downloadable if the repository were published with its history ([D2](#8-decisions-needed)). Still to decide: the internal QA notes. Two lock files (`package-lock.json`, `bun.lockb`), and the npm lock is stale against `node_modules`. The existing `*.txt` rule in `.gitignore` would also hide licence files named `*.txt`, so the self-hosted libraries' licence files need an exception. | |
| Dependency licences | 885 production packages, all permissive: 617 MIT, 159 Apache-2.0, 49 ISC, 35 BSD, plus a few CC0, 0BSD and Unlicense. The only copyleft parts are optional: `jszip` is "MIT or GPL-3.0" (we take MIT), and sharp's server-side Windows binary bundles LGPL libvips (not distributed by us). Pyodide (MPL-2.0) would be redistributed unmodified once self-hosted. **Nothing blocks a permissive licence.** | |
| Build reproducibility | `next.config.ts` puts the build's wall-clock time into the bundle (`NEXT_PUBLIC_BUILD_TIME`), Next.js generates a random build id, and Vercel builds on its own machines. So two builds of the same commit differ, and nobody can tie the served files to a commit. | [next.config.ts](next.config.ts) |
| Next.js 16 | Nonce-based CSP forces every page to render dynamically, so the HTML differs per request. Next has experimental Subresource Integrity (`experimental.sri`), which stamps hashes on script tags at build time and allows static pages. A static export cannot contain proxy, headers or request-dependent route handlers. | `node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md`, `static-exports.md` |

## 3. Workstreams

### W1. The guided GPU switch

**Goal:** a user on a laptop with two GPUs gets training onto the dedicated one in about two minutes, without guesswork, and sees proof that it worked.

**Detect.**

- Read two signals, in the TF.js worker and on the page:
  - the WebGPU adapter's `info` (`vendor`, `architecture`);
  - the WebGL `UNMASKED_RENDERER_WEBGL` string, which in Chrome names the GPU in full ("ANGLE (Intel, Intel(R) UHD Graphics …)").
- Classify by vendor and model, not by description alone:
  - NVIDIA counts as dedicated;
  - Intel UHD and Iris count as integrated, and so does plain "Intel Arc Graphics", which is the integrated GPU in Core Ultra laptops; Intel Arc with an A- or B-series model number (A770, B580) counts as dedicated;
  - AMD "Radeon(TM) Graphics" and 600M–800M series count as integrated, while Radeon RX counts as dedicated;
  - SwiftShader or a fallback adapter counts as software.
- The browser cannot see a second GPU, so the Studio never claims the computer has one. The wording is "If this computer has an NVIDIA or AMD graphics card…".

**Where it appears.**

- The existing GPU badge in the Explorer becomes a button.
- The Model Builder's Resources panel gets a line before training.
- On the first TF.js run on an integrated or software adapter, a one-time notice appears: "Training on Intel UHD Graphics. Use your graphics card instead? About 2 minutes."
- A permanent *GPU* card in Settings.
- "Don't show again" is remembered per device.

**The steps, tailored to the user's system.**

- The OS and Windows version come from `navigator.userAgentData.getHighEntropyValues(["platformVersion"])`: a major version of 13 or more means Windows 11. The browser comes from the user-agent brands.
- **Route 1, recommended: Windows Settings → System → Display → Graphics.** Pick the browser (or *Add desktop app* and browse to it) and set it to *High performance*. It works for NVIDIA, AMD and Intel alike. Since Windows 10 20H1 this setting overrides the NVIDIA Control Panel's choice for the same app, by NVIDIA's own documentation. The guide shows the browser's usual install path to look for.
- **Route 2, Chrome and Edge: the force-high-performance-gpu flag.** A copy button for `chrome://flags/#force-high-performance-gpu` (pages cannot open `chrome://` links), then *Enabled*, then *Relaunch*. P0 confirms Edge's `edge://` form.
- **Route 3, the vendor's control panel,** for users who prefer it. NVIDIA Control Panel → *Manage 3D settings* → *Program settings* → add the browser → *High-performance NVIDIA processor*. AMD's equivalent where it still exists. The guide warns that this only takes effect when Windows has no preference of its own for the browser. Windows' own list and Graphics setting come first, which is why this route is not the default. If the check afterwards still shows the integrated GPU, the guide points back to route 1.
- Every route ends with "Restart the browser completely", including background windows, and a note that the browser will now use more battery. A matching *Undo* section explains how to switch back.

**Check afterwards.**

- The guide writes its state to `localStorage` before the restart.
- On the next load it re-reads the adapter and shows either "✓ Training now uses NVIDIA GeForce RTX 3050" or "Still on Intel UHD — try route 2".
- A two-second WebGPU matrix-multiply benchmark runs before the switch and after it, so the result is a measured number ("3.1× faster"), not a promise.

**Other systems.**

- macOS: Chrome's limitation is documented as Windows-only. Apple Silicon has one GPU, so no guide is needed.
- Linux hybrid laptops: launching the browser with PRIME offload (`prime-run`, `DRI_PRIME=1`). Shown only after it has been verified on a real machine.
- Firefox on Windows (WebGPU since 141) uses the same Windows setting.

**Done when** the whole flow works on this laptop in Chrome, Edge and Firefox. That needs the browsers set back to "Let Windows decide" while testing ([D10](#8-decisions-needed)). The exact Windows 10 and 11 wording is checked against screenshots, and the speed-up is recorded.

### W2. Local mode: the Studio without an account

**Goal:** opening DLWAY needs no sign-up. An account is only asked for when a feature needs our server, and the prompt says why.

- **`proxy.ts`:** remove the `/studio` redirect. Keep sending signed-in users away from `/login` and `/signup`.
- **Landing, navbar and docs:** "Open the Studio — no account needed". *Sign in* becomes secondary.
- **A shared `RequiresAccount` gate on the features that need our server.** It reads: "Sign in to use this. It runs through DLWAY's server: <what is sent>." The features:
  - database connections;
  - Kaggle;
  - Copilot;
  - the AI provider test;
  - Research analysis and arXiv search;
  - the relay for public Jupyter servers;
  - account settings.
- **Pipeline steps that need an account** fail with the same message.
- **Moved off our server where possible, so they work signed out:**
  - Hugging Face model search goes direct from the browser, the way Data Hub's Hugging Face import already works; a saved token stays optional.
  - The extensions marketplace becomes a static file.
  - Direct Jupyter connections to local servers already need no account.
- **Signing in uploads nothing.** Projects stay in the browser. The sign-in dialog says so.
- **Tests:** a signed-out pass through every view in the browser harness. This also means QA no longer needs a login.

**Done when** a fresh browser profile can create a project, import a CSV, transform it, train a model, run Python, build a dashboard and run a pipeline with no account and no request to `/api/*`.

### W3. The pricing page

**Goal:** "DLWAY is free. Organisations that need more, talk to us."

- **One plan: Free.** "Everything in DLWAY. No account needed. Runs on your device."
- **A *For organisations* section:** specialised features, support, deployment on your own servers, training. The button opens `/contact` with the topic preselected. The contact form is an online feature, and says what it sends.
- **Removed:**
  - the Pro and Max tiers and their PKR prices;
  - the comparison table and its non-existent features;
  - the waitlist;
  - the "Payment methods (Pakistan)" section.
- **Elsewhere:**
  - Settings drops the plan card and the limits (they were never enforced) and says "DLWAY is free".
  - The landing line "Comparing options? See pricing" is reworded.
- **Stripe routes:** no longer reachable from the interface. Deleting the code waits for the hosted-services decision ([D3](#8-decisions-needed)).

### W4. Our own copies of libraries, and two leaks closed

**Goal:** the core Studio contacts only DLWAY's own site. Any other host is contacted only by a feature the user starts, and the feature says so.

**Self-hosted libraries.** Each one gets the existing pattern: a postinstall copy from `node_modules` into `public/<lib>/<version>/`, a version-hashed path, immutable caching, the library's licence file copied alongside it, and `.gitignore` for the output.

| Library | Today | Plan |
| --- | --- | --- |
| TF.js 4.22.0 plus WebGPU and WASM backends | jsDelivr | Self-host. The backend packages are added with the safe lock-only procedure (see the npm hazard note). |
| TypeScript (compiling TS in the worker) | jsDelivr 5.4.5 | Self-host the installed version (≈9 MB, fetched only when a `.ts` file runs) |
| Pyodide 0.26.4 | jsDelivr | Self-host the core plus the packages the Studio loads itself. Size measured first ([D6](#8-decisions-needed)). Packages a user installs with `pip` stay online and are labelled as such. |
| Monaco 0.57.0 | jsDelivr, through the loader's default | `loader.config({ paths: { vs: "/monaco/<v>/vs" } })` |
| sql.js | jsDelivr | Self-host from `node_modules` |
| Prettier | unpkg | Add as a dependency and self-host `standalone` |
| d3, topojson, Leaflet (+ heat), world and US atlases | jsDelivr | Self-host. The sandboxed chart frame gets them from our origin. |
| Seaborn sample datasets, countries GeoJSON | raw.githubusercontent.com | Ship the small files in `public/samples/` (licences checked) |

**Leak 1: git through a third party.**

*The problem (checked 9 October 2026).*

- Commit, branch, diff and history run entirely in the browser. Only clone, pull and push talk to a remote.
- Browsers cannot talk to GitHub's git endpoints directly. `github.com/<repo>.git/info/refs` answers, but sends no CORS permission header (`Access-Control-Allow-Origin`), so the browser refuses to give the reply to the page.
- The standard workaround is a relay that adds that header. DLWAY's default setting is `https://cors.isomorphic-git.org`, a free relay run by the isomorphic-git project and sponsored by a hosting company. The library's own README recommends it only "for testing or small projects".
- Everything passes through the relay: which repository, the **access token** (sent as the password in the `Authorization` header), the code being pushed, and the code coming back. HTTPS stops people on the network reading it, but not the relay's operator. A token with the usual `repo` scope can read and write all of the user's private repositories.
- The default is silent: nothing in the Studio says that git traffic goes anywhere. The token itself is saved in plain text in `localStorage`, readable by any script that runs on our origin.

*The first idea, a relay on our own site, is dropped.* Looking at it properly:

- It moves the problem to us. The token and the code would still pass through a server, and that server is what this plan is trying to give no one cause to trust.
- Vercel limits a function's request body to 4.5 MB. Pushing a project with a notebook, a model or a dataset would fail.
- It would need sign-in to stop abuse, which undoes local mode for git.

*The plan.* Four steps, in order:

1. **Stop the silent default (phase A, small).**
   - No relay is set by default.
   - The first clone, pull or push shows exactly what a relay sees, and asks the user to choose.
   - Users who already have the old default get a one-time notice.
   - Public repositories need no token, so a read-only clone sends the relay nothing secret.
2. **GitHub direct mode: no relay at all (recommended; a spike first).**
   - GitHub's REST API allows browser requests from any origin, including the `Authorization` header (tested 9 October 2026: `Access-Control-Allow-Origin: *`, preflight answered 204). The browser talks to `api.github.com` and the token goes only to GitHub.
   - Pull reads the repository's tree and its files through the API; push creates the files, tree and commit through the API.
   - It is a real piece of work with real limits: GitHub only, many requests for a large repository, a rate limit of 5,000 requests an hour for a signed-in token, and care needed so local and remote commit ids stay in step. The one-request download route, the repository tarball, is not available: it redirects to `codeload.github.com`, which only allows the origin `render.githubusercontent.com`.
   - The spike answers three questions before anything is built: do commit ids survive a round trip, how long does a typical project take to pull, and which git operations cannot be done this way.
3. **Your own relay stays possible.** The setting remains for other hosts (GitLab, Bitbucket) and for people who want ordinary git behaviour. The docs give a short recipe for running the open-source relay on the user's own free Cloudflare or Vercel account, so the token only ever reaches their own server.
4. **Smaller tokens.** The setup guide walks through creating a fine-grained GitHub token limited to the one repository and to "Contents: read and write", instead of a classic token with access to everything.

Users with no GitHub account, or who don't want any of this, can still open a project folder on disk and use their normal git program; the Explorer already supports that. See [D5](#8-decisions-needed).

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
- the contact form;
- Transformers.js models fetched by Deployment demos;
- CDN links inside *exported* standalone pages. Those are the user's own files, and get an option to inline the library.

### W5. An offline-capable Studio

**Goal:** after the Studio has loaded once, it works with the network off. That gives anyone a test that needs no trust in us.

- **One service worker, `/sw.js`, for the whole site.** The Python cache worker's logic moves into it as a module, with its hash lock, strict mode and `vm`-sandbox tests unchanged, because two workers cannot share the site's scope.
- **What is cached:**
  - the Studio document;
  - the `_next/static` files the Studio uses (listed from the build manifest);
  - the workers;
  - the self-hosted libraries from W4.
- **Large optional parts** (Pyodide packages, TypeScript) are cached on first use, or ahead of time with *Make available offline*, which shows the measured download size first.
- **Navigation to `/studio/*`:** the network is tried first, and the cached document is used when offline. The cached document keeps the CSP header it was served with, so its nonce still matches.
- **Updates:**
  - A banner: "A new version of DLWAY is available — what changed".
  - The user decides when to switch, and can choose *Stay on this version*.
  - The interface is honest about that choice: browsers re-check the worker script itself, so staying is a convenience. The guarantee is the downloadable build (W10).
- **Features that need the network** show an offline state instead of failing.
- **A kill switch:** `/sw.js` can be told to unregister itself and clear its caches, in case a bad release ships.

**Done when** the network test (W6) passes its offline journey: load once, cut the network, run every core journey.

### W6. Network inventory and the network test

**Goal:** no new destination can appear without being declared, and every declaration is public.

- **The inventory.** `lib/privacy/networkInventory.ts` is one table with an entry per host and per server route. Each entry records:
  - the feature;
  - what is sent;
  - whether it passes through our server;
  - whether anything is stored, and for how long;
  - whether an account is needed;
  - how consent is given (a deliberate action, or an opt-in setting).
- **Four things are built from it, so they cannot drift apart:**
  1. **A static check in CI** (`scripts/check-network-hosts.mjs`, beside `check-bundle-discipline.mjs`). It scans the source and the built output for absolute URLs and WebSocket targets, and fails on any host missing from the inventory.
  2. **An egress test in CI.** Playwright runs the Studio in local mode with every request outside our origin blocked and recorded, including requests from workers (`context.route`). It runs the core journeys, then runs them again offline after one warm load. It fails on any request off our origin and on any `/api/*` call. These are the same journeys as W2's "done when".
  3. **The privacy page's table** of online features ([W7](#w7-the-privacy-policy)).
  4. **An in-app *Network activity* view** (Settings → Privacy). It lists each connection this session made, by feature, from `PerformanceObserver` resource entries and the service worker's log. This is a convenience: a dishonest page could lie in its own panel, which is why the offline test and the browser's DevTools are the real proof, and the view says so.
- **"How to check this yourself"** steps on the privacy page: DevTools' Network tab, the offline test, and the build-hash check from W9.

### W7. The privacy policy

**Goal:** short, accurate, specific, and generated in part from the inventory. Every statement can be checked.

**Who is responsible.** There is no company, so the policy does not name one. It says that DLWAY is an independent project, names the person who runs it and the country they are in (still needed: [D7](#8-decisions-needed)), and gives **info@dlway.org** as the contact for privacy requests and everything else. The false "Inc." and "Remote-first Company" lines are deleted. Being an individual does not remove the obligations a privacy law places on whoever runs the service, which is why the policy names a person rather than a brand. This plan is not legal advice.

**Commitments** (drafted here; final wording needs the details above and a read by someone who knows the law where the users are):

1. Your datasets, files, code, notebooks, models and training results are processed and stored on your device, in your browser's storage or your project folder. DLWAY's server has no endpoint that accepts them for storage.
2. There is no analytics, advertising, tracking or session-recording code, and there are no third-party cookies. The only cookie is the sign-in session, and only if you sign in.
3. You can use DLWAY without an account.
4. Every online feature is listed with what it sends, where to, whether it passes through our server, and what is kept. The table is generated from the code's own inventory.
5. What our server keeps:
   - if you have an account: your name, email, password hash and 2FA secret;
   - credentials you choose to save, encrypted: database connections, Kaggle and Hugging Face keys;
   - a log of database writes made through it;
   - server logs with request metadata (no request bodies) for a stated number of days. P0 confirms what our logger and the host record.
6. We do not sell, rent or share data, and never use your data to train models. The one exception is a legal requirement, and we say how we handle those.
7. **Changes.**
   - Sending any new kind of data anywhere needs an inventory entry; CI enforces that.
   - The change is published with the policy's full history in the repository, with 30 days' notice before it applies to an existing feature.
   - It is off by default.
   - Earlier releases stay downloadable (W10), so nobody is forced onto a version they do not trust.
8. How to verify all of this yourself (W6, W9).

**Also:**

- One contact address, info@dlway.org, used everywhere: the privacy and contact pages, `CONTACT_EMAIL`, and the contact form's inbox. The form's fallback address moves off `dlway.dev`, and `CONTACT_INBOX` is set to info@dlway.org in the hosting settings.
- The "Last updated" date taken from the file's commit date.
- A plain-language summary at the top.

### W8. Open-source preparation

**Goal:** the repository can be published the day you decide, without leaking anything or breaking anyone's rights. Publishing itself waits ([D1](#8-decisions-needed)).

- **Licence files:** `LICENSE-MIT`, `LICENSE-APACHE`, a README line, and `"license": "MIT OR Apache-2.0"` in `package.json` ([§5](#5-licence)). `THIRD_PARTY_NOTICES.md` is generated from the dependency inventory, plus the licences of the self-hosted libraries.
- **Secret scan of the whole history** with gitleaks, and separately trufflehog. Any finding is rotated, not just deleted. The QA notes and live-test files are checked for account details.
- **History cleanup:**
  - The CSV, `result`, `result.pq` and `docs/proposal/` are already gitignored and untracked (9 October 2026), but all four are still in the commit history. Pick one lock file and drop the other.
  - Decide whether to publish the full history, rewritten with `git filter-repo`, or start a clean public repository from a snapshot ([D2](#8-decisions-needed)). Until then, nothing is pushed to a public place.
- **Internal material:** move the root `*_plan.md` files into `docs/plans/`; keep or remove the QA notes ([D2](#8-decisions-needed)).
- **The right to license:** confirm that your university's rules for final-year projects leave you free to license the code, and that every contributor agrees ([D11](#8-decisions-needed)).
- **Contributor files:** `CONTRIBUTING.md` (Developer Certificate of Origin sign-off; contributions under the same dual licence), `CODE_OF_CONDUCT.md`, `SECURITY.md`, `/.well-known/security.txt`, issue and PR templates, and `.env.example` listing every server variable without values.
- **A security pass on the server routes before the code is public:** rate limits, the SSRF guard, authentication on every route, and error messages that do not leak.
- **A name rule for forks** ([D9](#8-decisions-needed)). The code licence does not cover the DLWAY name. A short note lets forks do anything, while asking a *modified* build not to present itself as DLWAY, so nobody can ship a data-collecting copy under our name.
- **A lock file that can be trusted:**
  - Regenerate `package-lock.json` in a clean clone.
  - Check that `npm ci` reproduces a working tree; the tests and the browser smoke scripts pass.
  - Only then retire the local `node_modules` that runs ahead of the lock.

### W9. Published build hashes

**Goal:** anyone can confirm that the files dlway serves are exactly the files built from a given public commit.

**A build anyone can reproduce:**

- the Node version pinned;
- `npm ci`;
- `NEXT_PUBLIC_BUILD_TIME` set to the commit's timestamp, not the clock;
- `generateBuildId` returning the commit hash;
- the postinstall copies made deterministic.

A second, independent CI job rebuilds and compares. If byte-for-byte reproducibility cannot be reached with Turbopack, we fall back to *attested* builds (provenance without reproducibility) and say so.

**Build once in public CI, deploy that exact output.**

- GitHub Actions builds the tagged commit, deploys it with `vercel deploy --prebuilt`, and publishes `release-manifest.json`. The manifest lists the commit, the build id and the SHA-256 of every file served statically: `_next/static/**`, `public/**` and the self-hosted libraries.
- The manifest is signed with GitHub's build-provenance attestation (Sigstore), so `gh attestation verify` proves which workflow and commit produced it.
- The site serves the same manifest at `/.well-known/dlway-build.json`. Settings → About shows the commit, the manifest hash and a link to the CI run.

**The HTML document.**

- A per-request CSP nonce makes the Studio document differ every time, so it cannot be hashed.
- P0 tests Next's experimental SRI with a static Studio document: hash-based CSP, `integrity` on every script, the document itself in the manifest.
- Fallback: the verifier checks every script, worker and WASM file the document references, and that its inline scripts are only Next's data payload.

**Checking tools.**

1. **`node scripts/verify-deployment.mjs https://<dlway>`,** which anyone can run from a clone. It fetches the served manifest, compares it with the release's attested manifest, then downloads and hashes every listed file.
2. **Later, a small open-source browser extension.** It hashes what *this* browser actually executes and compares that with the published manifest. This is the model Meta's Code Verify uses for WhatsApp Web, and it is the only check that also catches a server sending one particular user different code.

**Gated on publishing ([D1](#8-decisions-needed)).** CI, the reproducibility work and the verify script can be built and tested privately first.

### W10. Downloadable and self-hostable builds

**Goal:** anyone can keep running a version they trust, forever, on their own computer or server.

- **The static Studio.**
  - A second build target produces the Studio as a static export.
  - It contains local mode only: no API routes and no proxy. CSP goes in a `<meta>` tag, and server-backed features show "not available in this build".
  - Every release attaches it as a zip, with its manifest and attestation. **Releases are never deleted.**
  - To run it: any static web server on `localhost`, for example `npx serve` or `python -m http.server`. A local address counts as a secure context, so workers, OPFS and the File System Access API work. Opening the file directly (`file://`) would not, and the README says so.
- **The full app as a container image** (`ghcr.io/<owner>/dlway`), with `.env.example`, for organisations that want the server features on their own infrastructure. Their database and AI keys never touch ours.
- **Install from the browser.** The hosted site is installable as an app (PWA), giving offline use and the update prompt from W5. It is the easiest route, but not a pinned version; the zip is.
- **Moving work across.** A self-hosted copy runs on a different origin, so its browser storage is separate. Projects move between copies with the existing `.dlway` bundle export and import.

### W11. Independent audit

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

Findings and fixes are published either way ([D8](#8-decisions-needed)).

## 4. Order of work

| Phase | Work | Needs |
| --- | --- | --- |
| **A. Honest basics** | W7 first version (correct the false claims, fix the address, add the online-features table by hand), W3 pricing, W2 local mode, W1 GPU guide, W6 inventory file | D7 (the name and country); D10 to test W1 |
| **B. Close the leaks** | W4 self-hosted libraries, GitHub direct mode and map tiles; W6 static check and egress test in CI. (The small "no silent default relay" step of the git fix moves up into phase A.) | D5, D6 |
| **C. Offline** | W5 service worker (merging the Python worker), offline journeys added to the W6 test | — |
| **D. Ready to publish** | W8 in full: licence files, notices, secret scan, history plan, contributor files, route security pass, trustworthy lock file | D2, D9, D11 |
| **E. Publish and prove** | W9 build hashes, attestations and verify script; W10 static zip, container image and PWA | **D1** |
| **F. Outside eyes** | W11 audit; the verifying browser extension | D8 |

A, B and C make the product honest and testable now, whatever is decided about publishing. D and E turn "testable by someone who can read our private code" into "testable by anyone".

## 5. Licence

**Chosen, as you asked: MIT OR Apache-2.0, at the user's option.** The same dual licence is used across the Rust ecosystem and many other projects.

- **Why permissive and not AGPL.** The AGPL protects people who use someone else's modified, hosted copy, but it does that by restricting what everyone else may do with the code. You asked for the most freedom, so a permissive licence fits.
- **Why both licences.**
  - A user may take the code under whichever suits them.
  - MIT is the shortest, and works with GPL-2.0 projects.
  - Apache-2.0 adds an explicit patent licence from every contributor, protecting users against patent claims over the code.
  - Offering both gives everything either one gives.
- **Why not public-domain-style licences (0BSD, Unlicense, CC0).** They drop attribution and the patent licence. They also handle software patents poorly, and public-domain dedication is not recognised everywhere.
- **What the licence does not cover.**
  - The DLWAY name and logo ([D9](#8-decisions-needed)).
  - Third-party code keeps its own licences. All of it is compatible: see the dependency row in [§2](#2-where-we-are).

## 6. Testing

| Workstream | Tests |
| --- | --- |
| W1 | Unit tests for adapter classification (fixture strings from Chrome, Edge and Firefox on Intel, NVIDIA and AMD, including empty descriptions), OS and browser detection, and resuming the guide after a restart. On this laptop in three browsers: the full flow and the benchmark. |
| W2 | Proxy tests (signed out → Studio loads; signed in → `/login` redirects); one test per gate; a signed-out run of the browser harness over every view. |
| W3 | Render test; the link goes to `/contact` with the topic; no Stripe call is reachable from the interface. |
| W4 | The static host check finds no jsDelivr, unpkg or GitHub raw host in core code; the self-hosted files match their packages' hashes; the git proxy forwards only to allowed hosts (tests for SSRF, an open proxy, and body logging). |
| W5 | Service worker unit tests, including the Python lock and strict-mode tests carried over unchanged; the update, "stay" and kill-switch flows in the browser; the offline journeys. |
| W6 | The check catches a newly added host (mutation test); the egress test catches a planted request; the privacy table and the inventory agree. |
| W9 | Two independent builds produce the same manifest; the verify script passes against a preview deployment and fails when one served file is altered. |
| W10 | The static zip runs the core journeys from `npx serve`; the container starts from `.env.example` with only local features enabled. |

## 7. Risks

- **Size and bandwidth.** Self-hosting Pyodide and TypeScript makes deployments larger and moves traffic from jsDelivr onto our host. They are measured before committing to them (D6).
- **Next.js SRI is experimental,** and may not cover everything the Studio loads. The verifier's fallback covers that case.
- **Exact reproducibility may not be reachable** across machines. Attested builds are the fallback, and we say so publicly.
- **A broken service worker can trap users on a bad version.** The defences: versioned caches, the kill switch, and tests of the update path.
- **Publishing the code helps attackers read it as well.** The route security pass (W8) comes before publishing.
- **Commitments in a privacy policy are legal promises.** They need the responsible person's name and country, and a read by someone who knows the law where the users are, before they go live. With no company, the person running DLWAY carries those promises personally.
- **GitHub direct mode may not cover everything git does** over the REST API, and is GitHub-only. The spike finds out before any build, and user-run relays remain for everything else.
- **Local mode means we can no longer contact most users.** That is accepted as the point of it.

## 8. Decisions needed

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | When to publish, and what (you said this waits). Whatever is chosen, the Studio's browser code must be public for W9 to mean anything. | Publish the whole repository after phase D, unless the hosted decision says otherwise |
| D2 | Publish the full git history (cleaned with `filter-repo`), or start a clean public repository from a snapshot. The ignored files are still in history, so ignoring them is not enough on its own if history is published. Keep or remove the QA notes. | A clean snapshot; keep the plans, drop the QA notes |
| D3 | The Stripe routes and plan code: delete now, or leave unreachable until the hosted decision | Unreachable now, delete with the hosted decision |
| D4 | Copilot without an account: call AI providers directly from the browser where they allow it, so prompts skip our server; or keep Copilot behind sign-in | Sign-in now; direct calls as a follow-up |
| D5 | Git remotes ([W4](#w4-our-own-copies-of-libraries-and-two-leaks-closed)). Is GitHub the only remote that matters? If so, build "GitHub direct" (no relay; a spike first) and keep user-run relays as the option for other hosts. Our own relay is dropped. | Yes: stop the silent default now, spike GitHub direct, keep user-run relays |
| D6 | Pyodide self-hosting: the core plus the packages the Studio loads, or everything | Core plus loaded packages; the rest online and labelled |
| D7 | **Decided in part (9 October 2026):** no company; contact is info@dlway.org. Still needed: the name to show as the person who runs DLWAY (your real name, or a handle if you prefer) and the country. | Your call |
| D8 | Audit route and budget | Free steps now, OSTIF once the code is public, a paid audit if funded |
| D9 | The name rule for forks | Forks are welcome; modified builds may not call themselves DLWAY |
| D10 | Testing W1 on this laptop means setting Chrome and Edge back to "Let Windows decide" for a while | Yes, restored afterwards |
| D11 | Confirm nothing stops you licensing the code: your university's rules for final-year projects, and any other contributors | Your call |

## 9. Out of scope

- The installable local runtime with PyTorch and TensorFlow ([explorer_gpu_training_plan.md](explorer_gpu_training_plan.md)), deferred.
- Python model authoring without an install (a Keras-compatible layer over TF.js), still an option to plan separately. Note that TF.js itself has had no release since 4.22.0 in October 2024.
- Which parts of DLWAY are open and which are hosted (you said this waits), and any paid services.
- Accessibility and performance audits.

## 10. Sources

- Chrome, [WebGPU: Troubleshooting tips and fixes](https://developer.chrome.com/docs/web-platform/webgpu/troubleshooting-tips): Windows-specific limitations, the `force-high-performance-gpu` flag, the Windows Graphics setting.
- NVIDIA, [Setting the preferred graphics processor](https://www.nvidia.com/content/Control-Panel-Help/vLatest/en-us/mergedProjects/nv3d/Setting_the_preferred_graphics_processor.htm): since Windows 10 20H1, Windows' GPU assignment overrides the Control Panel's setting for that application.
- Next.js 16 guides shipped in `node_modules/next/dist/docs/01-app/02-guides/`: `content-security-policy.md` (nonces force dynamic rendering; experimental SRI), `static-exports.md` (unsupported: proxy, headers, request-dependent route handlers), `progressive-web-apps.md`; and the `generateBuildId` reference.
- WhatsApp and Cloudflare's Code Verify, as reported by [The Register](https://www.theregister.com/2022/03/10/whatsapp_cloudflare_code/) and [The Hacker News](https://thehackernews.com/2022/03/heres-how-to-find-if-whatsapp-web-code.html).
- OSTIF, [2025 annual report](https://ostif.org/2025-annual-report/) and the Linux Foundation's [Add a project for security audit](https://docs.linuxfoundation.org/lfx/crowdfunding/apply-for-crowdfunding/add-a-project-for-security-audit).
- NLnet, [NGI Zero stock-taking and the new programmes](https://nlnet.nl/news/2026/20260612-NGIZero-stocktaking.html) and [NGI Zero review](https://nlnet.nl/NGI0/review/background/).
- Git relay checks, 9 October 2026: `curl` with an `Origin` header against `github.com/<repo>.git/info/refs` (no CORS header), `api.github.com` (`Access-Control-Allow-Origin: *`, and a preflight that allows `Authorization`) and the tarball's `codeload.github.com` redirect (allows only `https://render.githubusercontent.com`); the isomorphic-git README ("for testing or small projects"); Vercel, [FUNCTION_PAYLOAD_TOO_LARGE](https://vercel.com/docs/errors/FUNCTION_PAYLOAD_TOO_LARGE) (4.5 MB request and response body limit for non-streaming functions).
- Repository checks run on 9 October 2026: dependency licences (885 production packages), tracked-file sizes, hosts referenced by client code, server routes called by the Studio, `npm view @tensorflow/tfjs` (latest 4.22.0, 21 October 2024).
