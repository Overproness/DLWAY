# DLWAY's own analytics and an admin panel (replacing PostHog)

**Status:** plan only, nothing built.

**Written:** 25 November 2026.

**What it turns on:** an admin panel at `/admin`, open only to the team's own accounts. It shows **how many visitors** DLWAY has, **how many signups**, **how many people use the service**, and **which modules** they use. Errors and frustration clicks are a free extra, because they are already collected. PostHog is removed.

**Standing instructions this plan follows:**

- Keep it to *normal* analytics: fixed reports that answer the questions above. No session replay, no heatmaps, no funnel or cohort builders.
- Keep the promises on the privacy page, or change the page in the same release. Events are tied to a random browser id, never to a name or email. No IP address is stored. The off switch, Do Not Track and Global Privacy Control are honoured. The team's own accounts are left out.
- Only the existing stack: MongoDB through mongoose ([lib/db.ts](lib/db.ts)), Next route handlers and server components, and Recharts for charts. No new npm packages.
- The PostHog onboarding packages (`posthog-js`, `posthog-node`, `@posthog/ai`, OpenTelemetry) stay out of the repo for good.

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [How it works](#3-how-it-works) · [Workstreams](#4-workstreams) · [Order of work](#5-order-of-work) · [Testing](#6-testing) · [Risks](#7-risks) · [Decisions needed](#8-decisions-needed) · [Out of scope](#9-out-of-scope) · [Sources](#10-sources)

## 1. Summary

The browser half of DLWAY's analytics is already good, and it stays. It has:

- a fixed list of allowed events;
- text scrubbing in the browser and again on the server;
- the off switch, Do Not Track and Global Privacy Control;
- the industry and offline AI modes;
- the list of excluded accounts.

**Only the server half changes.** Today [app/api/analytics/route.ts](app/api/analytics/route.ts) forwards each batch to PostHog. Instead it will **store the events in our own MongoDB**, and new **admin pages** will read them.

The admin panel answers:

| Question | Where the answer comes from |
| --- | --- |
| How many visitors? | Distinct browser ids per day, week and month; visits; pages; where visitors came from (referring site, campaign tags); country; device |
| How many signups? | A server-side record each time an account is created, by email, Google or GitHub; signups per day; visitor → signup conversion |
| How many people use the service? | Accounts that opened the Studio each day (DAU, WAU, MAU), new against returning accounts, and weekly retention. This is counted on the server **separately from the usage events** ([§3.1](#31-what-is-counted)). |
| Which modules? | For each Studio module: people who *used* it (at least 10 s of active time), visits, total and median time, trend against the previous period, signed-in against signed-out |
| (Free) What is breaking? | The top errors per module, errors shown to people, and repeated clicks on the same control, all already collected |

**Order:** **A1** store events (and keep PostHog running alongside) + Overview, Traffic and Modules pages → **A2** signups, active accounts and retention → **A3** errors page and a few "did something real" events → **A4** remove PostHog. See [§5](#5-order-of-work).

## 2. Where we are

| Area | Today | Code |
| --- | --- | --- |
| Browser collector | A random id in `localStorage` (`dlway:aid`) stands for the browser. Another in `sessionStorage` (`dlway:sid`) stands for the visit, so it is per tab. The browser sends seven events: `module_view`, `module_time` (active seconds, idle after 60 s), `ui_click`, `rage_click`, `client_error`, `user_error` and `feedback_sent`. Batches hold up to 20 events, go out every 4 s, and use `sendBeacon` when the page hides. Clicks inside grids, trees and the code editor carry no label. | [browser.ts](lib/analytics/browser.ts), [client.ts](lib/analytics/client.ts), [clicks.ts](lib/analytics/clicks.ts), [moduleTimer.ts](lib/analytics/moduleTimer.ts) |
| Allowed events and properties | Zod batch schema; per-event property allowlist; module ids from the feedback list (`projects`, `explorer`, `model-builder`, `data-hub`, `prepflow`, `pipelines`, `research`, `dashboard`, `deployment`, `fine-tune`, `ai-copilot`, `settings`, `website`, `other`) | [events.ts](lib/analytics/events.ts), [feedback.ts](lib/feedback.ts), [moduleOf.ts](lib/analytics/moduleOf.ts) |
| Consent | Settings → Privacy switch, `?analytics=off`, Do Not Track and Global Privacy Control, AI policy modes (industry and offline turn analytics off), `ANALYTICS_EXCLUDED_ACCOUNTS` (emails, `*@domain`, `uid:`) | [preference.ts](lib/analytics/preference.ts), [exclusion.ts](lib/analytics/exclusion.ts), [PrivacyCard.tsx](components/studio/settings/PrivacyCard.tsx) |
| Server route | `GET` says whether to collect. `POST` applies a 60/min per-IP rate limit (in memory), checks the policy, parses, checks exclusions again (only when an access token was sent; beacons carry none) and forwards to PostHog with the Vercel country header. **Without `POSTHOG_API_KEY`, analytics is off entirely.** | [route.ts](app/api/analytics/route.ts), [server.ts](lib/analytics/server.ts) |
| What is missing for the admin questions | Signups are not events (only `User.createdAt` in Mongo). Events carry no "signed in" flag. Every website page counts as module `website`, with no page, referring site, campaign or device. There is no site-admin role anywhere (the only "admin" is the AI-organisation role) and no `/admin` route. | [models.ts](lib/models.ts) |
| Accounts | `User` holds `userId`, `email`, `provider` (`email`, `google`, `github`), `plan` (`free`, `pro`, `max`), `twoFactorEnabled` and `createdAt`. Accounts are created in `createUser` (email) and `findOrCreateOAuthUser` (Google, GitHub). Access tokens last 15 minutes and are refreshed through `/api/auth/refresh`. The Studio page checks the `dlway_refresh` cookie against Mongo before rendering. There is no account-deletion route. | [db-helpers.ts](lib/db-helpers.ts), [_lib.ts](app/api/auth/_lib.ts), [studio page](app/studio/[[...view]]/page.tsx) |
| Hosting | Vercel (serverless functions), MongoDB (Atlas cluster tier not recorded in the repo) | [vercel.json](vercel.json), [lib/db.ts](lib/db.ts) |
| Privacy page promises | "Usage events are tied to a random identifier kept in your browser, not to your name or email address"; "Usage events pass through our own server to PostHog … without your IP address or any account details"; no analytics cookies; off switch, DNT and GPC; team accounts excluded | [app/privacy/page.tsx](app/privacy/page.tsx) |
| Tests | Analytics unit tests; a policy test that mocks `forwardToPostHog` | [analytics.test.ts](__tests__/analytics/analytics.test.ts), [telemetry-policy.test.ts](__tests__/ai/telemetry-policy.test.ts) |
| Mentions of PostHog to change | README (env table and the analytics section), `.env.example`, the privacy page, `server.ts`, the route, the two tests | |

## 3. How it works

### 3.1 What is counted

| Measure | Definition | Honest limits (shown under the chart) |
| --- | --- | --- |
| **Visitor** | A browser: distinct `visitorKey` (a keyed hash of the browser's random id, [§3.3](#33-storage-in-mongodb)) with at least one event in the period | One person on two browsers counts twice. Clearing site data makes a new visitor. People with analytics off, DNT or GPC, and the team's accounts, are not counted. So the numbers are **lower than reality**. |
| **Visit** | One `sessionId` (one tab session) | A second tab is a second visit |
| **Page view** | A `module_view` | |
| **Bounce** | A visit with one page view and less than 10 s of active time | |
| **Used a module** | At least 10 s of `module_time` in it during the visit | The bare `/studio` opens the Explorer, so plain *views* of the Explorer overstate it. The 10-second rule is what makes "which module" honest. |
| **Signup** | An account created (email, Google or GitHub), recorded on the server at that moment | Excluded and admin accounts are not counted |
| **Active account** | An account that opened the Studio, or refreshed its session, that day. It is recorded on the server under a keyed hash of the account id ([D1](#8-decisions-needed)). | Counts accounts, not people. It is not joined to the usage events, so it says how many accounts were active, not what they did. |
| **New / returning account** | Active on its signup day / active on a later day | Starts the day this ships. Earlier activity can't be rebuilt. |
| **Retention** | Of accounts that signed up in week W, the share active in week W+1, W+2, … | |
| **Live now** | Visits with an event in the last 5 minutes | |

**Why active accounts are counted separately from the events.** The privacy page promises that usage events are not tied to an account, and that promise stays. The server already knows which account refreshed its session, because it signs the tokens. Counting "this account was active on 25 November" there, under a keyed hash, answers "how many people use DLWAY" without linking any click or module visit to anyone. Module use is reported per *visitor*, split into signed-in and signed-out visitors by a yes/no flag.

The alternative is to tie events to account ids. That would give "which modules does each account use", but the privacy page would have to change. See [D1](#8-decisions-needed).

### 3.2 Changes to the events

All changes go through [events.ts](lib/analytics/events.ts) so the allowlist stays the single source of truth.

1. **`module_view` gains `page`** for website pages, from a fixed list worked out from the path in `moduleOf.ts`: `home`, `pricing`, `docs`, `tutorials`, `blog`, `about`, `contact`, `feedback`, `login`, `signup`, `reset-password`, `privacy`, `other`. Studio views keep `module` as today. Query strings and slugs are never read.
2. **The first `module_view` of a visit** also carries:
   - `ref`: the referring site's host only (from `document.referrer`; our own host is dropped; known search engines are grouped, for example `google`);
   - `utm_source`, `utm_medium` and `utm_campaign` from the landing address, cut to `[a-z0-9._-]`, 40 characters.

   This needs two new property kinds, `host` and `token`, in `normalizeProp`.
3. **Server-added fields, never trusted from the browser:**
   - `signedIn`: true when the request carries a valid access token *or* a validly signed `dlway_refresh` cookie. Beacons send cookies but not the `Authorization` header.
   - `country`: the Vercel header, as today.
   - `device`, `browser` and `os` families, from Next's `userAgent()` helper. The user-agent text itself is never stored.
4. **Server-side records** (not events from the browser):
   - `signup { method }`, written where accounts are created;
   - the "account active" day ([§3.1](#31-what-is-counted)), written from the Studio page render and from `/api/auth/refresh`, at most once per account per day per server instance.
5. **Signup source (A2):** the browser keeps the first visit's `ref` and `utm_source` in `sessionStorage` and sends them with the signup request. They are stored on the signup record only when analytics is allowed in that browser ([D8](#8-decisions-needed)).
6. **"Did something real" events (A3)**, counts only, never names or content:

   | Event | Properties |
   | --- | --- |
   | `project_created` | |
   | `dataset_added` | `source`: upload, url, kaggle, huggingface, cloud, paste, generate, web, connector, samples, stream, camera |
   | `flow_saved` | PrepFlow |
   | `model_trained` | `kind`: neural, classical, head |
   | `pipeline_run` | `trigger`: manual, schedule, dataset, file; `ok` |
   | `deployment_published` | `target` |
   | `copilot_message` | |
   | `device_connected` | `transport`, for the sensor plan |

   These answer "do people get past opening a module".

### 3.3 Storage in MongoDB

**Database:** a separate database on the same cluster (`dlway_analytics`), or a different cluster through an optional `ANALYTICS_MONGODB_URI`. That way analytics can never crowd the accounts data ([D5](#8-decisions-needed)). The models live in `lib/analytics/models.ts`.

**Keys:**

- `visitorKey = HMAC-SHA256(anonId, ANALYTICS_SECRET)`, cut to 16 bytes;
- `sessionKey`, made the same way from `sessionId`;
- `accountKey = HMAC-SHA256("acct:" + userId, ANALYTICS_SECRET)`.

The raw browser ids and account ids are never written. Without the secret, the database alone can't be matched to a browser or an account. The server can still recompute an `accountKey` from a user id, so "pseudonymous" is the honest word, and the privacy page says so.

| Collection | One document per | Fields | Kept |
| --- | --- | --- | --- |
| `sessions` | visit | `sessionKey`, `visitorKey`, `day`, `firstAt`, `lastAt`, `entryPage`, `ref`, `utm`, `country`, `device`, `browser`, `os`, `signedIn` (true if ever), `views`, `events`, `seconds.<module>`, `modules` (set, used ≥ 10 s) | 13 months (TTL) |
| `events` | event (no `ui_click`) | `ts`, `day`, `name`, `module`, `page`, `props`, `sessionKey`, `visitorKey`, `signedIn` | 14 days (TTL); for drill-down and fixing mistakes in the totals |
| `click_days` | day × module × role × label | `count`, `rage` | 90 days |
| `error_days` | day × module × kind × message | `count`, `visitors` (set, capped at 1,000) | 90 days |
| `account_days` | account × day | `accountKey`, `day`, `firstSeenAt` | 25 months |
| `signups` | account created | `at`, `day`, `method`, `ref`, `utm_source`, `accountKey` | kept |
| `daily_totals` | finished day | visitors, visits, page views, bounces, signups, active accounts, per-module people, visits and seconds | kept; written the first time a report reads a finished day that has none yet, so no cron job is needed |

**Writing.** The route answers `204` at once and does the database work in Next's `after()`. Per batch that is one upsert on `sessions` (`$setOnInsert` for the entry fields, `$max` on `lastAt`, `$inc` on the counters, `$addToSet` on modules), one `insertMany` on `events`, and `$inc` upserts on `click_days` and `error_days`, all in one `bulkWrite` per collection.

**Days.** Every record keeps the UTC time and also a `day` in one reporting time zone, `ANALYTICS_TIME_ZONE` ([D4](#8-decisions-needed)), worked out with `Intl.DateTimeFormat`. Each "day" in the panel is then the team's own calendar day.

**Indexes:**

- `sessions {day:1}`, `{visitorKey:1, day:1}`, `{lastAt:-1}`
- `events {ts:1}` (TTL), `{day:1, name:1, module:1}`
- `account_days {day:1, accountKey:1}` (unique)
- `signups {day:1}`
- plus the TTL indexes for each collection's retention period

**Size, worked through for 1,000 visits a day:**

| Collection | Arithmetic | Size |
| --- | --- | --- |
| `sessions` | 1,000/day × ~0.6 KB × 400 days | ≈ 240 MB |
| `events` | ~12 non-click events per visit × 250 B × 14 days | ≈ 42 MB |
| Everything else | | small |

This fits a paid shared tier comfortably, but it is close to the free tier's storage limit. Hence the separate database, the shorter retention if needed, and [D5](#8-decisions-needed). The free tier also caps operations per second, and roughly 5,000 batches a day is far below that.

### 3.4 Keeping the numbers clean

- **Exclusions:**
  - `ANALYTICS_EXCLUDED_ACCOUNTS`, as today;
  - admin accounts ([§3.5](#35-who-can-open-the-admin-panel)), which are left out automatically;
  - `?analytics=off` for a test browser, as today;
  - the same lists applied to `signups` and `account_days`.
- **Bots:** drop the batch when `userAgent(req).isBot` is true or a token from [lib/crawlers.ts](lib/crawlers.ts) matches.
- **Wrong origin:** drop a `POST` whose `Origin` header is present and is not this site.
- **Floods:**
  - keep the per-IP limit;
  - cap each visitor at 2,000 events a day (checked against `sessions.events`);
  - drop an event whose time is more than a day off, as today.
- **Spoofing:** anyone can send made-up browser events to a public endpoint, as with every analytics tool. Visitor and module numbers are estimates. **Signups and active accounts come from the server** and can't be faked this way.

### 3.5 Who can open the admin panel

- **The list:** `DLWAY_ADMIN_ACCOUNTS`, a server-only environment variable holding email addresses and `uid:…` account ids, read by `lib/admin/access.ts → isAdminAccount()`. Whole domains are ignored here (sign-up does not check who owns an address).
- **Requirements:** signed in and on the list. (Two-factor sign-in was required at first; the user had that removed on 30 November 2026, see [D2](#8-decisions-needed).)
- **Pages:** `app/admin/**` are server components. They run the same session check as the Studio page (`verifyRefreshToken` → `isRefreshTokenValid` → `findUserById`), then `isAdminAccount`. Anyone who fails gets `notFound()`, so the panel's existence is not revealed. `/admin` is added to `PROTECTED` in [proxy.ts](proxy.ts), gets `robots: noindex`, and is left out of the sitemap.
- **Data reads:** the pages call the report functions on the server directly, so no admin data API is needed. Two small route handlers, `/api/admin/analytics/live` (polled for "live now") and `/api/admin/analytics/export` (CSV download), run the same cookie check, answer `Cache-Control: no-store`, and return 404 to anyone else.
- **Audit:** every admin page load and export is written to the server log (pino) with the admin's account id and the report name.

### 3.6 The admin pages

All pages share a **range picker** (Today, 7 days, 30 days, 90 days, 12 months, or custom up to 400 days), **compare with the previous period** (a change in % on every tile), the reporting time zone in the header, a note on what is not counted, and **CSV export** for each table. Charts use Recharts, following the repo's dataviz guidance. Query results are cached for 5 minutes per range.

| Page | Contents |
| --- | --- |
| **Overview** `/admin` | Tiles: visitors, visits, signups, active accounts (today / 7 days / 30 days), visitor → signup conversion, live now. A visitors-and-signups chart per day. The top modules by people. Total accounts by plan (a count from `User`, no list). |
| **Traffic** `/admin/traffic` | Visitors and visits per day; bounce rate and median visit length; top pages and entry pages; referring sites; campaigns (`utm_*`); countries; device, browser and OS |
| **Signups** `/admin/signups` | Signups per day by method; by source (when known); conversion per day; total accounts over time |
| **Usage** `/admin/usage` | DAU, WAU and MAU; stickiness (DAU ÷ MAU); new against returning accounts; the weekly retention table. **Modules table:** people, visits, total hours, median minutes per visit, and change against the previous period, split by signed-in and signed-out. From A3, the "did something real" counts per module. |
| **Errors** `/admin/errors` | Top errors by module (count, visitors affected, first and last seen); errors shown to people; repeated clicks by module and control label |

Not in the panel ([D6](#8-decisions-needed)): a list of accounts with names or emails. That is account management, not analytics, and it would put personal data on a page this plan otherwise keeps free of it.

### 3.7 Removing PostHog

1. **A1:** `storeAnalyticsBatch()` replaces the forward. While `POSTHOG_API_KEY` is still set, the route **does both** ("dual write"), so the two can be compared for about two weeks ([D7](#8-decisions-needed)). Analytics is switched on by `ANALYTICS_ENABLED=true` (and a reachable database), no longer by the PostHog key.
2. **A4:** delete `buildPostHogBatch` and `forwardToPostHog` and the `POSTHOG_*` variables. Update the README env table and its analytics section, `.env.example`, the policy test (which mocks the new store function) and the privacy page.
3. **The user's step:** delete the PostHog project, or its data, in PostHog's own settings. Optionally export its history first (out of scope here unless asked).

### 3.8 Text changes that ship with it

- **Privacy page:**
  - Usage events are stored in DLWAY's own database, no longer sent to an analytics company.
  - The retention periods from [§3.3](#33-storage-in-mongodb).
  - Signups are counted.
  - The number of active accounts per day is counted on our server under a pseudonymous key, separately from usage events and never linked to them.
  - The new details: referring site, campaign tags, device type and country.
  - The promises about random ids, no IP addresses, the off switch, DNT and GPC stay true and stay on the page.
- **Settings → Privacy card:** the same, in one sentence.
- **README and `.env.example`:** `ANALYTICS_ENABLED`, `ANALYTICS_SECRET`, `ANALYTICS_TIME_ZONE`, `ANALYTICS_MONGODB_URI` (optional), `DLWAY_ADMIN_ACCOUNTS`.

## 4. Workstreams

| # | Workstream | Contents | Size |
| --- | --- | --- | --- |
| W1 | Store and ingest | `lib/analytics/models.ts`, `store.ts` (pure "batch → write operations" builder plus a thin writer), keys, days in the reporting zone, bot and origin filters, per-visitor cap, `after()`, TTL indexes, dual write | M |
| W2 | Event additions | `page`, `ref` and `utm_*` with the `host` and `token` kinds; server-added `signedIn`, device, browser, OS; the `signup` record in the three creation paths; `account_days` from the Studio page and the refresh route; exclusions applied to both; later the "did something real" events | M |
| W3 | Admin access | `DLWAY_ADMIN_ACCOUNTS`, `isAdminAccount`, 2FA requirement, `app/admin/layout.tsx` gate with `notFound()`, the proxy entry, noindex, admins excluded from analytics, audit log lines | S |
| W4 | Reports | `lib/analytics/reports/*.ts`: one aggregation per tile or table, the range and compare helpers, `daily_totals` written on read, 5-minute cache, CSV serialiser | M |
| W5 | Admin UI | Layout and nav, range picker, tiles, charts, tables, empty and "not counted" notes, live-now polling, export buttons. It should look like the rest of the site and use the existing UI primitives. | M |
| W6 | PostHog removal and text | [§3.7](#37-removing-posthog) and [§3.8](#38-text-changes-that-ship-with-it) | S |
| W7 | One-off backfill | A script that writes `signups` history from `User.createdAt` and `provider`, skipping excluded and admin accounts, so the signups chart starts from the first account. Active-account history can't be rebuilt. | S |

Sizes are rough, for one developer: S ≤ 2 days, M 3–5 days.

## 5. Order of work

| Phase | What ships | Done when |
| --- | --- | --- |
| **A1** | W1, W3, the `page`/`ref`/`utm`/device parts of W2, W4 and W5 for **Overview, Traffic and Usage → Modules**, dual write | An admin sees visitors, visits, pages, sources and module use for real traffic; a non-admin gets 404 at `/admin`; the stored documents contain no IP, user-agent text, raw id or account id (checked by a test); the numbers are within a few % of PostHog's for the same days |
| **A2** | Signup records, `account_days`, W7 backfill, the Signups page, DAU/WAU/MAU, new/returning, retention | Signups match the `User` collection (minus excluded accounts); DAU counts the team's test account when it isn't excluded and drops it when it is |
| **A3** | Errors page; "did something real" events and their Usage columns | Each event appears in the panel after a manual run of the action |
| **A4** | W6: PostHog removed, text updated | No reference to PostHog in code, env or docs (apart from history files); privacy page reviewed against the code |

## 6. Testing

- **Unit (vitest):**
  - the new property kinds (`host`, `token`) reject anything else;
  - `page` mapping for every route group;
  - keys are stable and different per secret;
  - `day` in the reporting zone at midnight edges;
  - bot, origin and cap filters;
  - exclusions applied to signups and active accounts;
  - the batch-to-write-operations builder (pure, so it is tested without a database);
  - `isAdminAccount` with every entry syntax.
- **Privacy guard test:** run a batch full of tempting data (emails in labels, URLs, a long token, a file name) through the whole ingest builder. Assert the stored documents' key sets and values: no IP, no user-agent text, no raw `anonId`, `sessionId` or user id, scrubbed text only. Like the trust plan's W1 test, this fails if content creeps back in.
- **Route tests** (as in [telemetry-policy.test.ts](__tests__/ai/telemetry-policy.test.ts)):
  - industry, offline and excluded cases store nothing;
  - analytics off stores nothing;
  - the `after()` work runs.
- **Admin gate tests:**
  - no cookie → 404;
  - a valid non-admin → 404;
  - an admin without 2FA → the 2FA message;
  - an admin → the page;
  - the export route the same.
- **Reports against a real database:** a `__tests__/live/` suite (it needs `MONGODB_URI` pointing at a throwaway test database; `mongodb-memory-server` is not installed and must not be added casually). It seeds a scripted week of sessions, signups and active days and checks every tile and table against hand-worked numbers. It includes the ranges across a month end and the compare-with-previous maths.
- **Browser check:** open `/admin` signed in as an admin and as a non-admin (the user's signed-in QA browser; the sign-in check is never bypassed); generate traffic in a second, clean browser profile; watch "live now" and the day's numbers move.
- **Load:** 10,000 batches against a test database. Writes per batch stay at about four, and nothing is lost when a function instance ends right after answering.

## 7. Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Database size or operation limits (if on the free tier) | Writes refused, or the app database crowded | Separate analytics database or cluster; clicks only as daily counts; short raw retention; size numbers in [§3.3](#33-storage-in-mongodb); [D5](#8-decisions-needed) |
| `after()` work cut short on serverless | A few batches lost | Small writes; Vercel keeps the function alive for `after()`; accept a small loss, which is normal for analytics |
| Undercounting (ad blockers, DNT, the off switch) | Lower numbers than the team expects | First-party endpoint (fewer blocks than PostHog's domain); the "not counted" note on every page |
| Admin list misconfigured | Panel open to the wrong account, or to nobody | Server-only variable, 2FA requirement, audit log, 404 for everyone else |
| Privacy page and code drift apart | A broken promise | Text changes ship in the same release; the privacy guard test |
| Made-up events | Inflated visitor numbers | Filters in [§3.4](#34-keeping-the-numbers-clean); signups and active accounts come from the server |

## 8. Decisions needed

| # | Question | Recommendation |
| --- | --- | --- |
| **D1** | How to count "people using the service": (a) active accounts counted on the server under a pseudonymous key, kept apart from usage events; or (b) tie usage events to accounts, so modules can be reported per account (the privacy page must change) | **(a)**, plus the signed-in flag on events |
| **D2** | Require two-factor sign-in for admin accounts? | Decided: **no** (removed 30 November 2026) |
| **D3** | Retention: raw events 14 days, visits 13 months, active-account days 25 months, daily totals and signups kept | As listed |
| **D4** | Reporting time zone | The team's own (for example `Asia/Karachi`); one zone for the whole panel |
| **D5** | Where to store: a separate database on the current cluster, or a separate cluster; and which Atlas tier the app is on | A separate database now, with `ANALYTICS_MONGODB_URI` ready if size becomes a problem; check the tier before A1 |
| **D6** | Show a list of recent accounts (names and emails) in the admin panel? | No. Counts only. Account management would be its own plan. |
| **D7** | How long to keep PostHog running alongside, and export its history? | Two weeks side by side; no export unless the history matters to you |
| **D8** | When analytics is off in a browser: still count that person's signup? | Count the signup (it is an account record), but record its source only when analytics is allowed |

## 9. Out of scope

- Session replay, heatmaps, funnel and cohort builders, A/B tests, per-person timelines.
- Revenue analytics (pricing is switched off).
- Web performance numbers (Core Web Vitals through `useReportWebVitals`). This is a small follow-up if wanted.
- Live push updates in the panel; it polls every 30 s for "live now" only.
- Exporting PostHog's history (see [D7](#8-decisions-needed)).

## 10. Sources

- Next.js docs shipped with the installed version: `node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md` (work after the response, "such as logging and analytics") and `userAgent.md` (`isBot`, browser, device, OS); the guide `node_modules/next/dist/docs/01-app/02-guides/analytics.md`.
- MongoDB Atlas free and shared tier limits: [Atlas free-tier limitations](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/). Check the current storage and operation limits there before A1. A search on 25 November 2026 could not confirm the exact figures.
- Repository, read 25 November 2026: every file linked in [§2](#2-where-we-are), plus [trust_and_gpu_plan.md](trust_and_gpu_plan.md) W1/D12 on why the PostHog browser integration was removed.

## 11. Progress

### 11.1 Written 25–26 November 2026

The user answered the open decisions: **D1** count active accounts on the server, apart from the usage events ("I don't think I need per-account analytics, as long as the non-per-account one is accurate"); **D5** the free Atlas tier, "implement it, and if it is close to finishing I'll upgrade". The rest were taken as recommended (D2 two-factor required, later removed; D3 retention, D4 one reporting zone, D6 counts only, D8 signup always counted).

**Built and tested**

| Plan item | Where | Checked by |
| --- | --- | --- |
| W1 storage: a separate `dlway_analytics` database (own connection, `ANALYTICS_MONGODB_URI` optional), four collections with TTL indexes, HMAC keys, retention 400 / 90 / 400 days for visits / counts / things done, 760 days for active-account days | [models.ts](lib/analytics/models.ts), [keys.ts](lib/analytics/keys.ts), [ingest.ts](lib/analytics/ingest.ts), [day.ts](lib/analytics/day.ts) | store tests on an in-memory stand-in that applies Mongo's update operators; a test that nothing stored holds an address, user-agent text, raw id or account id |
| W2 events: page, referrer host, campaign tags, device, browser, OS and country; eight "got something done" events | [events.ts](lib/analytics/events.ts), [browser.ts](lib/analytics/browser.ts), [track.ts](lib/analytics/track.ts) | event normalisation tests; hooks listed below |
| W3 accounts: signups (source from a one-hour `dlway_src` cookie), active accounts per day (sign-in refresh and Studio open), both from the server and never joined to the events | [accounts.ts](lib/analytics/accounts.ts), the signup, Google, GitHub and refresh routes, the Studio page | cookie parsing, exclusions, Do Not Track and GPC |
| W4 reports in plain code over an `AnalyticsReader`: visitors, visits, pages, sources, countries, module use (10 s of active use counts), new versus returning, DAU / WAU / MAU, weekly retention, signup sources, errors, clicks, what people got done | [reports/](lib/analytics/reports) | a hand-worked scenario (three visitors, four visits, two signups against one, retention cohorts) |
| W5 admin: Overview, Traffic, Signups, Usage, Errors; range and comparison picker, tables beside charts, CSV downloads with a formula guard, a "visiting now" count that polls every 30 s; closed to everyone but `DLWAY_ADMIN_ACCOUNTS`, and a plain 404 for the rest | [app/admin/](app/admin), [components/admin/](components/admin), [lib/admin/](lib/admin), [app/api/admin/analytics/](app/api/admin/analytics) | access decisions, CSV, the five pages drawn on data and on "off" and "database down" |
| The endpoint: same-site check, bot and crawler filter, per-address rate limit, per-browser daily cap (4,000), policy check, answer first and store after the response | [app/api/analytics/route.ts](app/api/analytics/route.ts) | [route.test.ts](__tests__/analytics/route.test.ts), [telemetry-policy.test.ts](__tests__/ai/telemetry-policy.test.ts) |
| W6 PostHog removed from the code, the env example, the README and the privacy page (new text on what is stored, for how long, the `dlway_src` cookie, the server's account count and what the in-app switch does and does not change) | [privacy page](app/privacy/page.tsx), [PrivacyCard.tsx](components/studio/settings/PrivacyCard.tsx), [README.md](README.md), [.env.example](.env.example) | no `posthog` left in code or docs outside history files |

**"What people got done" events and where they are raised:** `project_created` (a new project from a template, from a folder without DLWAY's project file, from uploaded files or folders, [CodeEditor.tsx](components/studio/CodeEditor.tsx)), `dataset_added` ([datasetStore.ts](lib/dataHub/store/datasetStore.ts), with how it came), `flow_saved` ([saveFlowResult.ts](lib/ml/preprocessing/saveFlowResult.ts)), `model_trained` (neural in [modelSaving.ts](lib/ml/modelSaving.ts), classical in [runEvaluation.ts](lib/ml/runEvaluation.ts), head and fine-tune in their `records.ts`, and the pipeline Train steps in [coordinator.ts](lib/pipelines/runtime/coordinator.ts): only a step that ran and made a model, not a reused result), `pipeline_run` (when the run ends, with how it started and whether it succeeded, [coordinator.ts](lib/pipelines/runtime/coordinator.ts)), `deployment_published` ([publishDeployment.ts](lib/deploy/publishDeployment.ts)), `copilot_message` (the three Copilot surfaces; the message is never sent), `device_connected` ([recorderService.ts](lib/dataHub/streaming/recorderService.ts); the simulated board does not count).

**Where it differs from the plan**

- **No raw `events` collection.** A visit is one document of counters and times, and clicks, errors and "things done" are tallies per day, event, module and two short details. Nothing about one person's path is kept, which is also what the privacy page says. It cannot answer "what did this visitor do next", by design.
- **Reports are computed in JavaScript over lean documents**, not Mongo aggregations. At the free tier's sizes this is fast and testable without a server; the reader caps what it reads (400,000 visits and 200,000 tallies or accounts, with a note on the page when it cuts) and a five-minute memo answers repeat reads.
- **Signups are counted from the `User` collection**, so history from before analytics was switched on is already there; the `signups` collection only keeps where a signup came from. So no backfill step was needed.
- **No side-by-side run with PostHog.** The dual write of A1 was dropped: PostHog was already off in the code, so there was nothing to compare against. Its history stays in PostHog, and was not exported.
- **Pages are server-rendered with a link-based range picker** (no client state), except the charts and the live count.
- **Do Not Track and Global Privacy Control are honoured in the server's daily account count too** (the privacy page promised them for analytics), so people with either on are not counted as active. The in-app switch cannot be seen by the server, so it does not change that count, and the privacy page and the Usage page say so.
- `project_created`: opening a folder that already carries DLWAY's project file is not counted (it is an existing project). Opening the same folder without one twice makes two projects, and counts two. (Added 30 November 2026, with the counting of pipeline-trained models.)

**Not verified.**

- **Nothing was run against a real MongoDB.** No `mongod` was available and Docker was not running. The writer's update operators, the duplicate-key retry on a first write, the index definitions and the reader's queries are checked only through the in-memory stand-in. [analyticsMongo.live.test.ts](__tests__/live/analyticsMongo.live.test.ts) compares the real writer and reader with the stand-in on a throwaway server (`DLWAY_LIVE_ANALYTICS_MONGO_URL`); it has **never been run**, so its first run also checks the test.
- **Not clicked in a browser.** The Studio's sign-in check blocks the usual headless run, and the admin pages need a signed-in admin. The pages were rendered on the server with data, the routes were requested on a running dev server (a signed-out visitor gets the 404 they should), and everything was type-checked and linted. Things to look at first: the charts' look and legend, the range picker, the CSV downloads, the "visiting now" number, and a first real visit arriving in Traffic.
- **Atlas free tier.** The free tier is 512 MB with limited operations a second. The store is small by design (one document per visit, tallies per day), but check the size after the first week, and move to `ANALYTICS_MONGODB_URI` on another cluster if it grows.

### 11.2 To switch it on (the user's steps)

1. In `.env.local` (and the host's environment): `ANALYTICS_ENABLED=true`, `ANALYTICS_TIME_ZONE` (for example `Asia/Karachi`), `DLWAY_ADMIN_ACCOUNTS` (the email of your own, already existing account). Optionally `ANALYTICS_SECRET` (16 or more characters; keys are made from `JWT_SECRET` otherwise, and changing either makes returning visitors look new). Restart.
2. Open `/admin`. Use the site for a minute with analytics on and look for the visit in Traffic.
3. Remove the leftover `POSTHOG_*` and `NEXT_PUBLIC_POSTHOG_*` lines from `.env.local`, and delete the PostHog project (or its data) in PostHog's own settings: what it already received stays there until you do.
4. Run the live test once on a throwaway `mongod` if you can.
