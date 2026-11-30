# Contributing to DLWAY

Thank you for helping. This page covers how to set up, what every change must keep true, and how a pull request is reviewed.

## Before you start

- **Licence.** DLWAY is source-available: free for non-commercial use under the [DLWAY Community License](LICENSE.md), with a commercial licence for businesses and an [enterprise licence](ee/LICENSE.md) for code in `ee/`. See [docs/licensing.md](docs/licensing.md).
- **Contributor License Agreement.** Contributions are accepted under the [CLA](CLA.md), so DLWAY can offer them under all three licences. You keep your copyright. Agree to it in your first pull request's description (the CLA says how).
- **Bigger changes.** Open an issue first, so we can agree on the approach before you spend time on it.

## Setting up

```sh
npm ci            # also copies the pinned runtime libraries into public/ (scripts/runtime-assets.mjs)
npm run dev       # http://localhost:3000
npm test          # the unit tests (vitest)
npm run lint
```

Node 22.13 or later. Copy `.env.example` to `.env.local` and fill in what the features you work on need. This version of Next.js differs from older ones: read the guide in `node_modules/next/dist/docs/` before changing routing, rendering or configuration (see [AGENTS.md](AGENTS.md)).

## What every change must keep true

DLWAY promises that people's work stays on their device and that every online feature is declared. The build enforces part of this; the rest is on reviewers.

1. **No new destination without a declaration.** If your change makes DLWAY contact a host it did not contact before, or adds a server route, add it to [lib/privacy/networkInventory.json](lib/privacy/networkInventory.json): what is sent, whether it passes through our server, what is kept, and when it happens. `npm run check:network-hosts` (run before every build and in CI) fails until you do. The privacy page's table of online features is drawn from that file.
2. **No content in analytics.** Usage analytics may only send the events and details listed in [lib/analytics/events.ts](lib/analytics/events.ts). Never add a file name, dataset value, code, prompt, key or address to an event.
3. **No third-party scripts in the page.** Libraries the Studio loads at run time are served from DLWAY's own site, pinned by hash in [lib/net/ownCopies.json](lib/net/ownCopies.json). To add or update one, edit that file and run `node scripts/runtime-assets.mjs --pin`.
4. **Nothing of the user's on our server.** A server route may relay what a feature needs, but must not store project content. If a route must keep something, it goes in the inventory and the privacy policy.
5. **Tests.** Add tests for new behaviour. Generated files must be up to date (`npm run check:search-catalog` and the other `check:*` scripts).

## Pull requests

- Keep each pull request to one change, with a description of what it does and why.
- Fill in the checklist in the pull request template.
- A maintainer reviews every pull request. Changes to the server routes, analytics, authentication, the network inventory or the privacy policy get a second look.

## Reporting security problems

Please do not open a public issue. See [SECURITY.md](SECURITY.md).
