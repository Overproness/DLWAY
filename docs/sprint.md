# DLWΛY Sprint Tracker

Live sprint status for both products. See [`backlog.md`](backlog.md) for the full product backlog and epic list this pulls from. Sprints are 2 weeks; the cadence below is reconstructed from real commit history (`git log`) up through the rebrand to DLWAY, then tracked directly from this sprint onward.

**Team:** Muhammad Wasif Shakeel, Muhammad Muntazar
**Today:** 2026-09-18 · **Proposal defense held:** 2026-09-14 (outcome: pending committee approval to proceed into FYP-I)

---

## Current Sprint — Sprint 7 (2026-09-16 → 2026-09-29) — "DataHub & Model Builder Stabilization"

**Sprint goal:** Burn down the bug backlog that piled up behind the September feature push (transform recipes, HF import job), and ship a redesigned Model Picker before starting new feature work.

| Item | Product | Owner | Points | Status |
|---|---|---|---|---|
| BUG-142: Data Hub — active-dataset pointer doesn't update after a saved recipe is re-applied to a large Parquet import | Web | Muntazar | 5 | In Progress |
| BUG-147: Data Hub — Hugging Face "live" mode (`RemoteParquetRef`) re-fetches the full remote schema on every panel switch instead of caching it | Web | Muntazar | 3 | In Progress |
| BUG-139: Model Builder — canvas allows an invalid Dense→Embedding edge, which crashes TF.js codegen instead of failing validation | Web | Wasif | 5 | In Progress |
| BUG-151: Model Builder — resource estimator (param count / memory estimate) shows a stale value after an undo | Web | Wasif | 2 | To Do |
| UI-1: Redesign the Model Picker panel — clearer visual hierarchy between local templates and Hugging Face models, inline search, framework-icon badges | Web | Wasif | 8 | In Progress |
| UI-2: Model Picker — empty/loading/error states for the Hugging Face search path | Web | Muntazar | 3 | To Do |

**Sprint review (mid-sprint check-in):** BUG-142/147 traced to the same root cause (recipe re-apply doesn't invalidate the cached dataset handle) — fixing together. Model Picker redesign is in review; final visual pass scheduled before sprint close.

---

## Sprint History

### Sprint 6 (2026-08-22 → 2026-09-15) — "Persistence & Transform Recipes"
**Web:** `FileSystemDirectoryHandle` disk-handle persistence (IDB); `recipeStore` for transform-recipe persistence and full CRUD; Hugging Face import job with "live" (streamed, zero-copy) and "import" (batch) modes; landing-page snap-scrolling.
**Desktop:** No tracked commits this window under the shared repo cadence — Desktop's Core IDE (editor, terminal, LSP, extensions, ML Studio, AI copilot) was folded in as a single snapshot on 2026-07-01/02 and has been running as an untracked side effort since; this sprint is the first to formally include it going forward.
**Velocity:** 26 points (Web only; Desktop not yet pointed).

### Sprint 5 (2026-08-01 → 2026-08-21) — "Hub Integrations & Marketing Refresh"
Kaggle dataset search/import, Hugging Face model browser + fine-tune script generation, automated EDA panel, interactive 3D landing-page hero (`NeuralNetworkScene`), marketing + auth page refresh, Model Builder updates.
**Velocity:** 24 points.

### Sprint 4 (2026-07-24 → 2026-07-31) — "Stabilization"
Login fixes, data-deletion fix, `fetchWithTimeout` for auth request reliability, PrepFlow cap/system fixes, general optimization pass.
**Velocity:** 13 points (a deliberately lighter, bug-fix-focused sprint after Sprint 3's heavy feature push).

### Sprint 3 (2026-07-10 → 2026-07-23) — "Visualization & PrepFlow Depth"
Tableau/Power BI feature-parity pass on the Dashboard (encodings, analytics, layout), chart error-handling and UI polish, PrepFlow module updates, database adapter `aggregate`/`estimatedCount` methods, bundle-discipline CI check added.
**Velocity:** 29 points.

### Sprint 2 (2026-06-26 → 2026-07-09) — "Data Foundations & Account System"
Live database connection management + AES-256-GCM encryption, preprocessing module v1, table-metadata caching, password reset / 2FA / OAuth-connect / AccountPanel overhaul, pricing tiers + plan gating, Copilot usage tracking, GitHub/AI settings, Projects view, GPU-adapter detection.
**Velocity:** 34 points.

### Sprint 1 (2026-06-12 → 2026-06-25) — "Rebrand & Platform Migration"
Rebrand from "AI Studio" to DLWΛY across the app; migration from Vite/React Router to Next.js 16; CI/CD pipeline (`vercel-deploy.yml`); JWT auth, signup/signin, GitHub + Google OAuth; command-palette quick-open.
**Velocity:** 22 points.

### Sprint 0 (2026-02-13 → 2026-02-22) — "Studio MVP Bootstrap" *(pre-rebrand prototype, informal)*
Original Vite/React/shadcn scaffold, Studio UI, Monaco editor migration, N8N-style builder scaffolding, Python REPL, TF.js training loop with live charts, resource estimation. Built under the project's original name, before the "DLWAY" identity or the FYP framing existed. **Gap:** no commits between 2026-02-22 and 2026-06-12 (coursework/exam break) — noted here rather than hidden, since the proposal's velocity assumptions should account for terms with near-zero throughput.

---

## Burndown notes (honest version)

- Real velocity has ranged 13–34 points/sprint on Web alone, driven by one primary contributor plus intermittent contributions from the second team member and CI automation. FYP-II sprint planning (Table 6.1 in the proposal) should use the lower end of that range, not the peak, when committing to Desktop parity work — Sprint 4 shows how quickly velocity drops during a stabilization/bug-fix sprint.
- Desktop has no comparable velocity history yet. Do not present a Desktop burndown chart at the defense; there isn't one yet, and fabricating one would be worse than saying so.
- The two-person team has been effectively one primary contributor for most of the project (see `git shortlog -sn`) with the second member's contributions concentrated in fewer, larger commits. FYP-II role allocation (Table 7.1) should be revisited against this if it isn't already reflected.

## Next Sprint Preview — Sprint 8 (2026-09-30 → 2026-10-13, pending FYP-I approval)

Tentative goal: close out any Model Picker polish left over from Sprint 7, then start the first FYP-I Desktop epics — Python/environment detection and the visual model builder port. Final scope to be set at Sprint 7's retrospective.
