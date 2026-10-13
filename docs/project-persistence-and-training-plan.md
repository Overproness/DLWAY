# Projects, dataset versions, models and runs: what persists, what doesn't, and the plan

Audit date: 2026-10-11. Everything below was read from the code, not assumed; file references are to this repository at the time of the audit. Where a claim could not be verified by running the browser UI (this audit was done without a GUI), it says so.

## 1. Answers

| Question | Answer before this work |
|---|---|
| **Q1.** Does progress survive switching projects, in Chrome-class browsers (folder access) and Firefox/Safari (no folder access)? | **Mostly yes, with three real holes.** Both storage modes exist and every project's data is keyed by project id. Edits made in the last fraction of a second before a switch could be dropped, a training run could be filed into the wrong project, and the Projects list silently hides every project past the 20th most recent. |
| **Q2.** Can I train two separate models on different versions of a dataset, and/or at the same time? | **No, not from the Model Builder.** It always trains on the dataset's *current* version, has no version picker, doesn't record which version a model was trained on, has one model-design slot per project, and runs exactly one training at a time. Pipelines *can* pin a version per training step. |
| **Q3.** If I create a model, are its workflow and runs saved? | **Saved, but only partly usable.** The graph autosaves, each trained model is its own asset, and each run leaves a `trainingRun` record with its epoch history. But there is no screen that lists past runs, the run doesn't snapshot the design it used, and the live run panel is a single in-memory slot that is lost on reload and shared across projects. |

## 2. How storage works today (verified)

**Two storage modes, chosen by the browser.** `canSaveToFolder()` (`lib/studio/folderSupport.ts`) is true only where `showDirectoryPicker` exists (Chromium: Chrome, Edge, Brave, Arc, Opera). Where it doesn't (Firefox, Safari) the project lives entirely in the browser's own storage, and the UI says so (`BROWSER_ONLY_EXPLANATION`, shown in `ExplorerHeader.tsx`, `FilesPanel.tsx`, `Projects.tsx`).

- **Both modes**: the project manifest and every asset (graphs, runs, models, dashboards) live in IndexedDB (`lib/project-store.ts`, stores `projects` and `assets`). Datasets, their versions and file trees live in the `datasets`, `versions` and `trees` stores (`lib/dataHub/store/datasetStore.ts`); bytes live in per-project OPFS directories (`lib/dataHub/storage/opfs.ts`). A trained model with no folder is stored as a browser `modelArtifact` asset (`lib/ml/browserModels.ts`), one asset per run, never overwritten.
- **Chromium with a folder**: the same data is additionally mirrored to `.dlway/project.json`, `.dlway/visualizations/dashboard.json`, `models/`, and large datasets. The folder handle is persisted in IndexedDB (`lib/idb/diskHandles.ts`) and permission is re-requested after a reload.
- **Switching projects**: `setActiveProjectId` swaps the active id and the per-project tab lock (`lib/tabLock.ts`); the dataset store reloads for the new project (`datasetStore.load`); the Dashboard remounts (`key={activeProjectId}`, `StudioShell.tsx`); the Model Builder adopts the new project's active graph (`useBuilderGraph.ts`, `keyOf`). Coming back reloads from IndexedDB, so a dataset version and the dashboard built on it are still there.

## 3. Verified gaps

| # | Gap | Evidence | Effect |
|---|---|---|---|
| G1 | Dashboard's pending autosave is cancelled on unmount | `Dashboard.tsx:764-784`, autosave is an 800 ms debounce whose cleanup is `clearTimeout` | Switching project within 0.8 s of the last chart edit loses that edit |
| G2 | Model Builder drops unsaved graph edits when the active graph changes | `useBuilderGraph.ts:249-253`, `if (adoptedKey.current !== scheduledFor) return` (350 ms debounce) | Switching project or model within 0.35 s of an edit loses it |
| G3 | Nothing flushes the 250 ms IndexedDB write debounce when the page is hidden or closed | `project-store.ts:432` documents `beforeunload` as the use; no caller does it | Closing the tab right after an edit can lose it |
| G4 | A run is not tied to the project it started in | `modelSaving.ts:45,139,183` read `getActiveProject()` when the run *finishes* | Start training, switch project, and the model, run record and graph link are written into the project you switched to |
| G5 | Run output and "kept model" are module-level singletons | `runConsole.ts` (`snapshot`), `modelSaving.ts` (`lastKept`) | Project B's Model Builder shows project A's training output |
| G6 | Projects list is capped at 20 | `project-store.ts:925`, `projects.slice(0, 20)` | The 21st project hides the least recently used one from the list; its data stays in IndexedDB but can't be opened |
| G7 | Model Builder trains only on `currentVersionId` | `legacyDataRegistry.ts:117`; `Dataset.pinnedVersionId` is "stored/displayed but nothing downstream resolves against it" (`model/types.ts:228-232`) | Can't train on v2 while v3 exists without promoting v2, which changes it for the whole project |
| G8 | A run doesn't record the dataset *version* | `modelSaving.ts` records `datasetAssetId` only | Can't tell which version a model came from |
| G9 | One model design per project | `useBuilderGraph.ts:212` reuses the single `active.modelGraphId`; no create/switch UI | "Two separate models" means overwriting the first design |
| G10 | Past runs can't be viewed | `trainingRun` assets are written but nothing in `components/studio/builder/` reads them | Runs are saved yet invisible after the live panel resets |
| G11 | One training at a time, by design | `CodeEditor.tsx:2111` ("A run is already in progress."); one TF.js worker; `tfjsLease.ts` | No second run until the first finishes |

## 4. Plan

### Phase 0, never lose progress, never file work in the wrong project (G1-G6)
1. `project-store`: flush pending IndexedDB writes on `pagehide` and when the page becomes hidden, and when the active project changes.
2. Dashboard: on unmount, save a pending edit immediately instead of cancelling it.
3. Model Builder: before adopting a different graph or project, write the previous graph's unsaved edits to the *previous* project/asset explicitly (not "whatever is active").
4. New `RunContext` (project id, graph id, dataset id, dataset version id and number, graph snapshot) captured when a run **starts** and carried to completion. `keepTrainedModel` / `recordFolderModel` write to `context.projectId`.
5. Scope the run console and the "kept model" strip to the project the run belongs to.
6. Lift the 20-project cap on the Projects index.

*Done when:* a test starts a run in project A, switches to B, finishes the run, and finds the model and run record in A and nothing in B; dashboard/graph edits made immediately before a switch are present after switching back.

### Phase 1, version-aware training (G7, G8)
1. A version picker next to the dataset picker in the Model Builder, listing every version of the selected dataset (number, label, how it was made, rows).
2. A run trains on exactly the chosen version's rows.
3. Every `trainingRun` and `modelArtifact` records `datasetVersionId` and `datasetVersionNumber`; the version asset joins the run's lineage inputs.

*Done when:* two runs on v1 and v2 of the same dataset produce two models whose records name different versions.

### Phase 2, many designs, visible history (G9, G10)
1. Model switcher in the Model Builder header: New, Switch, Duplicate, Delete.
2. Each run stores a snapshot of the graph and training settings it ran with.
3. A "Runs" tab in the dock listing the project's persisted runs (newest first): design, dataset version, epochs, final loss/accuracy, duration. Selecting a run shows its stored loss/accuracy curves and links to the model.

### Phase 3, run several back to back (G11)
A training queue: while a run is going, **Train** becomes **Queue**; each entry snapshots its graph, settings and dataset version, and starts automatically when the previous run ends. Entries are visible and cancellable in the Runs tab and run only in the project they belong to.

### Explicit non-goals
- **Truly simultaneous training.** One browser tab has one GPU/WebGL budget and one shared TF.js runner; `lib/runtime/tfjsLease.ts` exists precisely because two trainings fight over GPU memory. Starting two runs "at the same time" is delivered as a queue, not as two parallel trainings.
- **The queue is not persisted across reloads.** Finished runs are; waiting ones are an intention, not progress.
- Python/remote-kernel training is recorded the same way where it already is, but is not made concurrent.

## 5. What shipped

| Gap | Fix | Where | Covered by |
|---|---|---|---|
| G1 | The dashboard's autosave is a small helper whose `flush` runs when the dashboard goes away, to the project the edit was made in | `lib/dashboard-store.ts` (`createDashboardSaver`), `Dashboard.tsx` | `__tests__/lib/dashboardSaver.test.ts` |
| G2 | Before another graph or project takes the canvas, unsaved edits are written to the graph and project being left (never the open one, never a deleted design or project, never a pinned Research graph) | `lib/ml/modelDesigns.ts` (`saveModelGraph`), `useBuilderGraph.ts` (`flushLeaving`) | `__tests__/lib/ml/modelDesigns.test.ts` |
| G3 | The IndexedDB write is made on `pagehide`, when the page is hidden, and when the open project changes | `lib/project-store.ts` | `__tests__/projectSwitch.test.ts` |
| G4 | A run carries a `RunContext` (project, design snapshot, dataset, dataset version) captured when it starts; the model, run record and links are written to that project | `lib/ml/runContext.ts`, `lib/ml/modelSaving.ts`, `CodeEditor.tsx`, `BuilderCanvas.tsx` | `__tests__/lib/ml/runOwnership.test.ts` |
| G5 | The run console records the project a run began in; another project's Builder shows no run, and Train waits with a reason. "Kept model" is only offered in the project that kept it | `lib/studio/runConsole.ts`, `useTrainingRun.ts`, `modelSaving.ts` | `runOwnership.test.ts`, `builderUi.test.ts` |
| G6 | Every project's session is also kept in IndexedDB, and projects saved before this change are copied there at first start. The Projects list merges both, so no project depends on the 20-entry `localStorage` index or its quota | `lib/project-store.ts` | `__tests__/projectSwitch.test.ts` (fails 5 of 6 against the previous `project-store.ts`) |
| G7, G8 | Version picker next to the dataset picker; a run reads exactly the chosen version; the run and the model record `dataVersionId` and the version number, and the version joins the run's lineage (which also keeps the version safe from clean-up). A model trained on a version other than the current one is saved as `name-vN` | `lib/dataHub/versionSource.ts`, `ModelBuilder.tsx`, `DatasetMenu.tsx` (`VersionMenu`), `lib/ml/runContext.ts` | `__tests__/dataHub/versionSource.test.ts`, `runOwnership.test.ts`, `builderUi.test.ts` |
| G9 | Model switcher in the Builder header: open, new, copy, delete | `lib/ml/modelDesigns.ts`, `DesignMenu.tsx` | `modelDesigns.test.ts`, `builderUi.test.ts` |
| G10 | Runs tab: every kept run with dataset version, curves and links; "Restore the design it used" from the snapshot each run keeps | `lib/ml/runHistory.ts`, `RunsPane.tsx` | `__tests__/lib/ml/runHistory.test.ts`, `builderUi.test.ts` |
| G11 | Training queue (see non-goals above for what it is and is not) | `lib/studio/trainingQueue.ts`, `BuilderCanvas.tsx` (Queue button), `RunsPane.tsx` | `__tests__/lib/studio/trainingQueue.test.ts` |

## 6. Verification, and what was not verified

- `tsc`, `eslint` on every touched file, `npm run check:bundle-discipline` and the full Vitest suite were run. The suite passes except for `__tests__/dataHub/engine/decimal.integration.test.ts`, which drives real DuckDB-WASM in Node and hangs in this environment with or without these changes (checked by running it against the original code).
- The new library code was checked with the real stores, the real TF.js code generator and the real run console; the new tests for G3, G4 and G6 were run against the previous source and fail there.
- The new UI (model switcher, version picker, Runs tab with the queue) is rendered and clicked in jsdom against the real project store (`__tests__/components/builder/builderUi.test.ts`). **It has not been driven in a real browser**: no full Studio session was run, and training itself (a TF.js worker producing a model) was not run end to end through the UI. The queue's hand-over to the Code editor is tested against a stand-in for the editor that follows the same events.
- Existing, unrelated findings left alone: a TypeScript error at `CodeEditor.tsx` (`event` implicitly `any`), and a `react-hooks/refs` lint error in `Dashboard.tsx`; both are present on the previous commit.

## 7. Known limits
- The queue runs TF.js (browser) training only; a Jupyter/Python run is bound to its project in the run console but cannot be queued.
- The queue is in memory. Reloading the page forgets waiting entries.
- The version chosen in the picker is remembered while the Studio is open, not stored with the model.
- A project folder keeps one model file per model name, so training twice on the same version under the same name replaces the file, as it always has. Training on a non-current version is named for that version so it does not collide.
