# Self-audit, 30 November 2026

What was checked, how, and what was found, so others can repeat it. Not an independent audit.

## 1. Where the Studio sends data

- **Method:** `node scripts/check-network-hosts.mjs --list` over `app/`, `components/`, `lib/`, `hooks/`, the worker scripts in `public/`, `proxy.ts` and `next.config.ts`; every server route under `app/api`.
- **Result:** 64 hosts named in the source and 63 server routes (64 with `/api/user/delete`), every one declared in `lib/privacy/networkInventory.json`. No host is contacted "whenever DLWAY is open"; every third-party contact belongs to a feature the person starts or switches on. The privacy page's table is drawn from the same file.
- **Limit:** this reads the source. Requests built from user input (a URL to import, a database host) are declared as a category, not host by host.

## 2. Analytics

- **Method:** read `lib/analytics/*`, `app/api/analytics/route.ts` and the commit that removed PostHog (`7cc0a763`, 11 October 2026).
- **Result:** no third-party analytics or session-recording code remains (`posthog` appears nowhere in the source or `package.json`). Events go only to `/api/analytics`, pass a fixed allowlist, and are stored as counts in DLWAY's own database under keyed hashes. The off switch, Do Not Track and Global Privacy Control are honoured in the browser; excluded and admin accounts are dropped on the server; industry and offline AI policies switch analytics off.
- **Follow-up:** the PostHog project that received data from 10 to 11 October 2026 should be deleted in PostHog's own settings if that has not been done.

## 3. Third-party code in the page

- **Method:** listed every CDN address in the client code and workers.
- **Result:** TensorFlow.js and its WebGPU and WebAssembly backends, the TypeScript compiler, the Monaco editor, sql.js, Prettier, d3, topojson-client, Leaflet, leaflet.heat and the world atlas are now served from dlway.org, 156 files pinned by SHA-256 (`lib/net/ownCopies.json`). Still fetched from CDNs, on demand and declared: Pyodide and its packages, PyPI wheels, packages added to JavaScript code steps, Transformers.js, ONNX Runtime, WebLLM and OCR language data other than English.

## 4. Secrets in the repository's history

- **Method:** every commit on every branch (1,030 commits) scanned for AWS keys, GitHub tokens, private keys, Stripe, OpenAI, Anthropic, Google and Hugging Face keys, Slack tokens, MongoDB connection strings with passwords and secret assignments (`JWT_SECRET`, `SMTP_PASS`, `FIREBASE_PRIVATE_KEY` and others). CSV data, lock files and vendored minified scripts were excluded. `.env.local` and `.env` have never been committed.
- **Result:** 12 matches, all placeholders or test fixtures: AWS's documented example key `AKIAIOSFODNN7EXAMPLE` in object-store tests, fixed test secrets in auth tests, and placeholders in `.env.example`. No real credential found.
- **Limit:** a pattern scan, not gitleaks or trufflehog. Run one of them before the repository is made public.

## 5. Account data and deletion

- **Method:** read `lib/models.ts`, `lib/ai/server-models.ts` and `lib/analytics/models.ts` for every collection holding per-account data.
- **Result:** self-service deletion added (`POST /api/user/delete`, Settings → Profile → Delete account). It removes sessions, password-reset tokens, database connections and their write log, saved Kaggle and Hugging Face keys, AI preferences, organisation membership, agent approvals, AI usage counts and reservations, the analytics records under the account's key, the account record (last, so a partial failure leaves a working account), and the Firebase record of a Google sign-in. It refuses while a subscription is running or the account owns an organisation.
- **Not covered:** Stripe's own customer record, and organisation audit entries the account created (kept for the organisation).

## 6. Licences

- **Method:** `node scripts/third-party-notices.mjs` over the installed production dependencies.
- **Result:** 892 packages, all permissive or with a permissive option (626 MIT, 161 Apache-2.0, 52 ISC, 39 BSD, and a few CC0, 0BSD, Unlicense, MIT-0, BlueOak, CC-BY-4.0 data and NIST). `jszip` is used under MIT. sharp's prebuilt binary bundles LGPL libvips; it runs only on the server and is not distributed. Nothing prevents DLWAY's own licensing.

## Repeating this audit

```sh
node scripts/check-network-hosts.mjs
node scripts/runtime-assets.mjs --check
node scripts/third-party-notices.mjs
npx vitest run __tests__/privacy __tests__/net/ownCopies.test.ts __tests__/account __tests__/release __tests__/lib/gitRelay.test.ts
```
