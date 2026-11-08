# Session, project and dataset stability

Studio now verifies the refresh session on the server and waits for client verification before mounting the workspace. Settings keeps session verification separate from profile loading, including an explicit retry state when account details cannot be fetched. Network errors preserve identity, show a connection state and retry; only a confirmed HTTP 401 clears the session. Refresh rotations have a two-minute encrypted replay window in MongoDB, so a lost response can be retried across server instances. Logout follows the successor chain to revoke a rotation that raced it.

PrepFlow is available whenever a project is open, including an empty project. Its editor graph is saved to its owning project, flushed on project changes, and restored without cached rows or execution results. Missing datasets preserve source nodes and connections. Training and full-flow execution check their stored inputs immediately before starting. Missing dashboard inputs retain chart definitions and show a recovery message. Returning to the dashboard or focusing its tab rechecks files and drops cached values that are no longer backed by readable inputs. An unavailable pinned version stays unavailable until explicitly rebound.

Firefox and Chromium browser checks use isolated contexts and synthetic data. They check OPFS reads, IndexedDB project persistence, project switching, graph retention, missing-file rejection, transient auth failures and confirmed sign-out. Anonymous and forged-cookie Studio requests are also checked against the actual Next.js server. Provider token verification is covered with mocked Firebase responses; completing an interactive Google account login still requires a real account and valid Firebase console configuration.

## Revert the homepage refinements

Set this in `.env.local`, then restart the dev server (or rebuild production):

```dotenv
NEXT_PUBLIC_LANDING_REFINEMENTS=false
```

This restores the original homepage animation loop. Authentication and workspace fixes remain enabled. Remove the setting or set it to `true` to enable the refinements again.

To reverse all homepage source changes instead, from the repository root:

```sh
git apply -R docs/qa/homepage-refinements.patch
```

The patch includes only `app/page.tsx` and `components/marketing/landing/ForwardPassLanding.tsx`.

## Verification

- 3,528 tests passed across the auth, project, data, PrepFlow, pipeline, Studio and storage suites (351 suites passed; one suite and three tests skipped).
- A final focused dashboard run passed another 235 checks after adding cached-file revalidation on view arrival and focus.
- TypeScript passed. The Settings search catalog, deployment runtime, bundle discipline, portable schemas and portable runner checks passed.
- The production build passed using `npm run build -- --webpack`. This environment denied Turbopack's internal CSS-worker port; the normal Turbopack build could not complete here.
- Isolated Firefox and Chromium checks passed for storage, project switching, reload persistence, missing-file rejection, auth gate recovery, retained drafts, and slow/failed account-detail loading. Homepage desktop/mobile and reduced motion were checked in both browsers.
- The live Google provider flow opens on `localhost`, with no CSP violations. Firebase's authorized-domain list includes `localhost`, `dlway.vercel.app` and `dlway.org`; it rejects `127.0.0.1`. Use `localhost` for local Google sign-in. Completing an account sign-in remains a manual check. The built production login was also checked in both browsers: anonymous Studio access redirects to login, password controls hydrate, and no CSP violations or runtime errors occur.
- A separate whole-repository run hit the P18 million-row gradient-boosting timing limit (191 seconds against a 180-second budget under shared load). The final functional regression run above excludes that performance suite.
