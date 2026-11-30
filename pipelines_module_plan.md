# Pipelines module implementation plan

**Status:** Built in phases since September 2026. This file is the original proposal and is kept as the reference for what each phase was meant to deliver (the section numbers in other documents point into it); what is built and what is left is tracked in [pipelines_next_phases_plan.md](pipelines_next_phases_plan.md) (current state in its section 1) and, for tables larger than memory, [pipelines_larger_tables_design.md](pipelines_larger_tables_design.md). Phases 0 to 5 and most of 7 are built; phase 6 (the desktop runner) is deferred on purpose; audio models and a native endpoint are not built. Where this document says "proposed", read "as proposed on 22 September 2026".

**Repository reviewed:** DLWAY Web Studio, 22 September 2026.

**Primary product brief:** [DLWAY_Description.md](DLWAY_Description.md).

**Objective:** Let users turn work they have already created across DLWAY into reusable, inspectable, repeatable workflows, with scheduling and event automation added on a sound execution foundation.

**Navigation:** [Current modules and gaps](#2-current-project-high-level-findings) · [Module integrations](#7-module-by-module-integration-requirements) · [Data contracts](#8-definition-revision-and-artifact-model) · [Execution](#9-execution-failure-and-recovery-semantics) · [Automation](#11-scheduling-and-event-driven-automation) · [Delivery backlog](#16-phased-delivery-backlog) · [Testing](#17-validation-and-test-strategy).

## 1. Product direction

Pipelines should be the orchestration layer across DLWAY. A user should be able to choose an existing dataset, attach a saved cleaning workflow, reuse a model and its training configuration, evaluate the result, refresh an existing dashboard, and produce a deployment package. The module should carry data, configuration, provenance, and execution results between these steps without repeated exports or reconfiguration.

The central interaction is **“Use existing project work.”** A pipeline node represents an operation on a saved asset, such as “Apply Customer Cleanup,” “Train Churn Model,” or “Refresh Sales Dashboard.” Users can inspect that asset and open its owning module to edit it. Specialized editing remains in Data Hub, PrepFlow, Model Builder, Code, Fine-Tune, Dashboard, and Deploy.

Three distinctions should be explicit in the product:

- **PrepFlow workflow:** the detailed transformation graph used to prepare data.
- **Model graph:** the layers/algorithms and configuration used to construct a model.
- **Pipeline:** the higher-level workflow coordinating those assets and other module operations.

An existing `PreprocessingPipeline` is therefore reusable inside a new pipeline; it is not the new orchestration document. Use separate types and persistence formats to avoid confusing these concepts.

### 1.1 Outcomes that define success

1. A user builds a useful pipeline from saved project assets without recreating their internal configuration.
2. A pipeline runs without requiring its source modules to be open or their React components to be mounted.
3. Every run identifies its exact inputs, asset snapshots, configuration, outputs, runtime, and failure location.
4. Outputs appear in the relevant existing module and in project lineage.
5. Repeating a run does not silently switch datasets, consume only preview rows, refit preprocessing on test data, or overwrite an unrelated result.
6. Data-engineering workflows are first-class: a pipeline does not need a model-training node to be useful.
7. Automation states exactly which runtime must remain available; closed-browser scheduling is not presented as a Web Studio capability.

## 2. Current project: high-level findings

This plan is based on the product description, `docs/backlog.md`, `docs/sprint.md`, the Studio shell, shared stores, module entry points, workers, and core data/ML services. This was a source-level survey, not a full runtime or security audit. A type declaration or a backlog claim alone is not treated as proof of an end-to-end execution path.

The checkout is a Next.js application with React, TypeScript, Zustand, React Flow, browser workers, IndexedDB, OPFS, DuckDB-WASM, and TensorFlow.js. `README.md` contains older stack descriptions; the installed dependencies and current source take precedence. The backlog describes a separate `DLWAY-IDE` repository. Its native implementation was not reviewed here, so desktop integration below is a contract and dependency, not an assertion that this checkout already contains it.

### 2.1 Module inventory and reuse opportunities

| Module / foundation              | What exists in this checkout                                                                                                                                                         | What Pipelines should reuse or add                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Studio shell                     | Lazy-loaded views for Projects, Code, Data Hub, Connections, PrepFlow, Model Builder, Dashboard, Deploy, Fine-Tune, account/settings, Git, and Copilot. No dedicated Pipelines view. | Add a project-scoped view and commands using the existing loading/mounting conventions.                       |
| Projects and assets              | `StudioProject`, typed assets, active selections, lineage links, change counters, activity, browser persistence, project locking, and manifest mirroring.                            | Register pipeline definitions and run summaries; extend asset resolution and dependency management.           |
| Data Hub                         | Local/URL ingestion, format parsing, dataset library, immutable dataset versions and file trees, schema/ML roles, profiling/EDA, lineage, storage/archive, and dataset bundles.      | Resolve exact dataset versions; publish outputs through the same dataset infrastructure.                      |
| Connections                      | Server-mediated database/HTTP/vector connection management, schema/preview/batch/aggregate paths, credentials, live access and bounded snapshots.                                    | Persist reusable source specifications, renew runtime credentials, and support reliable refresh operations.   |
| Kaggle / Hugging Face            | Search/import and provenance; HF imported and live remote-Parquet datasets; Kaggle update checking; model discovery.                                                                 | Reuse source identities and immutable upstream revisions; distinguish refresh from reading a saved snapshot.  |
| Data Hub transformations         | Saved hashed recipes, parameters, SQL compilation through DuckDB, JS fallback, and application to dataset versions.                                                                  | Expose recipe execution as a pipeline adapter with explicit input versions and output destinations.           |
| PrepFlow                         | React Flow graph, multiple sources, joins/unions, transform registry, validation, preview results, materialization, worker dispatch, and legacy linear serialization.                | Persist complete reusable graphs and formalize strict execution, fitted state, and named inputs/outputs.      |
| Model Builder                    | Persisted model graphs and training settings, code generators, schema hints, topology validation, resource estimates.                                                                | Train from a graph snapshot and explicit data binding without routing through an active editor tab.           |
| Code and training runtimes       | Monaco workspace, Python/Pyodide, JS sandbox worker, TF.js worker, generated code, live training output, model/checkpoint saving.                                                    | Extract runtime clients and a structured code-step contract; persist reliable training run records.           |
| Fine-Tune                        | In-browser fine-tuning for eligible tabular project models and a separate Hugging Face script-generation path.                                                                       | Save reusable fine-tune configurations; distinguish executed training from generated external scripts.        |
| Deploy / inference               | Saved-model loading, TF.js and HF inference, compatibility smoke checks, and export/demo generation paths.                                                                           | Add durable deployment recipes, batch prediction/evaluation adapters, and package outputs.                    |
| Dashboard / BI                   | Multi-page report, widgets bound to datasets, filters, calculations, parameters, bookmarks/stories, and aggregation. One saved main report per project today.                        | Bind report inputs to exact run outputs; refresh and retain report snapshots without replacing layout.        |
| Copilot                          | Chat/agent infrastructure, tools, workspace bridge, permission handling, provider integration.                                                                                       | Add structured pipeline tools and access to graph/run diagnostics.                                            |
| Git / workspace files            | Source-control services and editor-owned workspace/disk operations.                                                                                                                  | Make definitions and small configuration snapshots readable, diffable project files.                          |
| Jobs / notifications / resources | Job queue, progress, cancellation/retry, notifications, profiling/export/archive handlers, hardware estimates.                                                                       | Reuse presentation and resource accounting; add durable orchestration and completed-run history.              |
| Account / Settings               | Authentication, provider/connection credentials, preferences, notifications, and plan handling.                                                                                      | Apply existing access checks and add pipeline defaults without requiring a cloud account for local execution. |
| Extensions                       | Extension-related code exists, but the Studio extension view is currently disabled.                                                                                                  | Keep a future adapter registration seam; do not make marketplace delivery a dependency.                       |

### 2.2 Important gaps the implementation must address

| Finding                                                                                                                                                                                                                                                   | Why it matters                                                                                  | Required response                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `ProjectAsset.version` is a change counter, not a general immutable revision store.                                                                                                                                                                       | An asset ID plus counter does not guarantee its old content can be retrieved.                   | Snapshot executable configurations and code dependencies into immutable pipeline revisions/run inputs.    |
| Some consumers resolve `currentVersionId` through the legacy data registry. Dataset pins are not consistently enforced downstream.                                                                                                                        | “Use version 3” can otherwise execute against version 4.                                        | Introduce one explicit, version-aware resolver and migrate pipeline adapters to it.                       |
| PrepFlow's save path flattens a selected chain; `flattenGraphToPipeline` rejects joins/unions and emits empty fitted states.                                                                                                                              | The full live graph and its fit results are not a reusable saved workflow yet.                  | Add complete graph persistence and fitted-state capture; keep the legacy serving format compatible.       |
| `runGraph` catches node errors and skips unresolved nodes instead of returning a strict overall execution result.                                                                                                                                         | A wrapper awaiting its promise could incorrectly report success.                                | Add strict execution results and required-output validation before registering a PrepFlow adapter.        |
| CodeEditor owns runtime hooks and important file/model event handlers.                                                                                                                                                                                    | UI navigation and editor state currently influence execution.                                   | Extract services callable independently of React; UI events remain navigation mechanisms only.            |
| Model persistence in the TF.js editor path depends on project-folder handles; without them save calls can be skipped.                                                                                                                                     | Browser-only pipelines could finish training but have no model for the next step.               | Add durable browser artifact storage and explicit save acknowledgements before claiming training success. |
| Fine-tune settings and several deployment choices are component state rather than complete reusable configuration assets.                                                                                                                                 | Users cannot reliably select and replay this work.                                              | Add named saved recipes and make manual module actions use the same service contracts.                    |
| `evaluationRun`, `predictionDataset`, and `deploymentConfig` exist as asset types, but a complete unified pipeline-ready implementation is not established by those declarations.                                                                         | The desired lifecycle needs new integration work, not only a picker.                            | Build typed evaluation, prediction, and deployment services with acceptance tests.                        |
| Deployment validation is a smoke check using sample input, not held-out model evaluation.                                                                                                                                                                 | A successful smoke test says little about model quality.                                        | Keep compatibility validation separate from evaluation metrics and promotion gates.                       |
| The job scheduler is an in-session concurrency queue, not a clock/event scheduler. Job persistence keeps queued/running/failed jobs, not complete successful history.                                                                                     | Recurrence, recovery, and run comparison need additional state.                                 | Add pipeline run/attempt persistence and a separate trigger service.                                      |
| Current data paths have bounded or materializing behavior: model-builder cursor sampling is capped at 5,000 rows; database snapshot mode at 25,000; JS recipe fallback has a 2,000,000-row guard. Some loaders allocate full data before checking limits. | Reusing previews or assuming unlimited streaming would produce incorrect or unstable pipelines. | Track completeness, estimate memory before loading, and require explicit sampling/full-snapshot policies. |
| The `.dlway` bundle is currently dataset-oriented.                                                                                                                                                                                                        | It is not yet a complete portable pipeline/project package.                                     | Version its format to carry pipeline dependency closure and safe import/remapping.                        |

## 3. Scope and delivery boundaries

### 3.1 First vertical slice: reusable data workflow

Deliver a complete manual flow: **saved dataset → saved transform recipe or PrepFlow → data-quality check → new dataset version → refresh existing dashboard**. Include version resolution, persistence, logs, failure reporting, reload recovery, cancellation, and lineage. This proves orchestration before adding every runtime.

This slice is an internal milestone, not the completion of the requested module. The first complete Web release must also integrate saved model graphs, training, code, eligible fine-tuning, evaluation, prediction, and deployment packaging.

### 3.2 First complete Web release

- Project pipeline library; create/edit/duplicate/archive; visual DAG and readable definition view.
- Saved-asset picker and “Add to pipeline” from the major modules.
- Manual runs, validation, sample previews, run history, diagnostics, safe retry, and reproducible replay.
- Data Hub snapshot sources, recipes, full saved PrepFlow workflows, registered code steps, supported model training, eligible fine-tuning, evaluation, batch prediction, Dashboard refresh, and deployment packages.
- Explicit runtime capability checks, dataset completeness, artifact persistence, and dependency snapshots.
- Browser-session schedule and project dataset-version triggers, delivered only after run ownership/recovery are sound.
- Export/import with dependency validation; source-control-friendly definitions.

### 3.3 Subsequent releases

- Reusable remote refresh recipes, richer trigger policies, incremental ingestion, and local warehouse tables/views.
- Parameter sweeps and reusable nested pipelines with bounded expansion.
- Native execution and unattended scheduling through a desktop/local runner contract.
- Actual endpoint promotion, external output connectors, file watchers, webhooks, and database change capture only where a runtime/connector explicitly supports them.

The first release excludes arbitrary Python-to-graph reverse engineering, distributed execution, unrestricted loops, cloud orchestration infrastructure, automatically running imported code, and general remote database writes. These are separate capabilities, not hidden assumptions.

## 4. Core user journeys

### 4.1 Turn existing work into a pipeline

1. Open Pipelines in the current project and choose **From existing work**.
2. Select a dataset, saved recipe/PrepFlow, model graph, report, or saved training configuration.
3. Show dependencies known from project lineage, distinguishing confirmed links from suggestions. Allow the user to include upstream assets and choose missing operations.
4. Create a draft graph with existing configurations referenced, explicit data bindings, and unresolved items marked.
5. Configure only orchestration decisions: input/output bindings, runtime, exposed parameters, output destination, and failure policy.
6. Validate, inspect the resolved execution plan, and run.
7. Open resulting datasets, report snapshots, models, and metrics in their owning modules.

Importing lineage must not turn every historical artifact into an executable step. A saved model is a reusable model input; a training run is historical evidence from which a new training recipe may be reconstructed only if enough configuration exists.

### 4.2 Refresh a business report

Use an existing orders snapshot and customer dataset, reuse a join/cleanup recipe, assert key uniqueness and nonnegative revenue, write a new `clean_orders` version, then refresh the existing report against that exact version. If validation fails, preserve the last successful report binding and show the failing rule and counts.

Later, replace the orders snapshot with a saved connection refresh step and add a weekday schedule without recreating downstream work.

### 4.3 Repeat an ML experiment

Select a saved model graph and dataset version; define train/validation/test partitions; fit preprocessing only on training data; apply the fitted state to the other partitions; train; evaluate; save metrics, predictions, model, and preprocessing together. Compare this run with a prior run using the same evaluation cohort.

Changing epochs or a feature selection creates a new definition revision or explicit run override. Replaying an old run retains its original data and source snapshots.

### 4.4 Batch-score new data with an existing model

Choose an existing model artifact and a newly imported dataset, validate the input schema, reuse the model's fitted preprocessing, generate a versioned prediction dataset, and refresh a results dashboard. Training is optional.

### 4.5 Fine-tune and package a candidate

Reuse an eligible base model and a saved fine-tune recipe, evaluate against a held-out dataset, require configured metric thresholds, and build a deployment package only when the candidate passes. A failed quality gate leaves the candidate inspectable and the previously selected deployment unchanged.

Hugging Face script generation is a distinct export operation with file outputs. It must not produce a successful training run or a trained-model output unless a supported runner actually executes and validates the result.

## 5. User experience and module navigation

### 5.1 Pipeline library

Show project pipelines with name, description, tags, draft/published revision, last-run status/time, next due time, runtime, and trigger state. Actions: open, run, validate, duplicate, export, archive, and inspect dependencies. Search by name or referenced asset; filter by status/runtime. Empty state leads with selecting existing assets and offers a small set of useful templates.

Templates should include data cleanup/report refresh, retraining/evaluation, batch scoring, and fine-tuning/package generation. A template declares required asset slots and capabilities; it must not fabricate compatible assets or embed credentials.

### 5.2 Editor

- **Left:** saved project work grouped by module, plus a smaller operation palette.
- **Center:** React Flow DAG with typed ports, clear step labels, validation state, and run overlays.
- **Right:** selected step's asset revision, bindings, parameter overrides, runtime, output policy, retry policy, and “Open in [module].”
- **Toolbar:** save, validate, run, cancel, undo/redo, zoom/fit, revision selector, and definition view.
- **Lower panel:** validation issues, run timeline, logs, metrics, output previews, and lineage.

Execution state belongs to a run overlay, not to the editable graph definition. Editing a draft during execution does not change the in-flight run. New asset revisions show a visible update indicator with a configuration diff and explicit adopt/update action.

### 5.3 Binding and run dialogs

Bindings use named slots such as `orders`, `customers`, `train`, `validation`, `test`, `model`, and `predictions`; users should not need to understand storage handles. Show column mappings, target/feature roles, split policy, and missing/incompatible schema fields where relevant.

Before a run, display the exact definition revision, resolved data versions, sample/full-data scope, parameter overrides, runtime availability, output destinations, network dependencies, and resource estimates. Block invalid configurations before expensive work. Running a valid pipeline should not require repeated confirmations for routine local output creation.

### 5.4 Run detail

Show a step timeline, input/output versions, attempts, logs, error classification, metrics, duration, and resource usage where measurable. Each output has an “Open in Data Hub / Dashboard / Deploy / Code” action. Offer distinct actions for **replay original inputs**, **run with current inputs**, and **retry failed work**; these must not be aliases.

Use accessible labels beyond color, keyboard node selection/connection alternatives, logical focus handling, reduced-motion support, and an outline/list view for navigating larger graphs. At narrow widths, show one inspector panel at a time. Virtualize long histories/logs and avoid live announcements for every high-frequency progress update.

## 6. Integration architecture

```mermaid
flowchart TD
  A[Existing module assets] --> B[Version-aware asset resolver]
  C[Pipeline editor and definition] --> D[Validate and freeze execution plan]
  B --> D
  D --> E[Durable run coordinator]
  E --> F[Module operation adapters]
  F --> G[Browser runtime services]
  F --> H[Future native runner]
  G --> I[Artifact storage and dataset versions]
  H --> I
  I --> J[Lineage and run history]
  I --> K[Data Hub / Dashboard / Models / Deploy]
  E --> L[Job Centre and notifications]
```

### 6.1 Separation of responsibilities

| Layer                     | Responsibility                                                                                      | Must not own                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Pipeline UI/store         | Editing, selection, layout, validation display, run subscriptions.                                  | Worker lifecycle or execution correctness.       |
| Definition/revision store | Drafts, immutable executable revisions, dependency snapshots, migrations.                           | Large datasets or live tensors.                  |
| Asset resolver            | Project-scoped lookup, exact versions, readiness, source/code snapshots, schema and completeness.   | Implicit active-dataset selection.               |
| Compiler/validator        | Typed edges, DAG order, capability checks, resolved bindings, parameter validation, execution plan. | Performing user code during dry validation.      |
| Run coordinator           | Durable state transitions, dependency readiness, attempts, cancellation, leases, commit decisions.  | Reimplementing data transforms or ML algorithms. |
| Operation adapters        | Translate explicit inputs/configuration into existing module services and typed outputs.            | Navigation events or hidden UI state.            |
| Runtime services          | Worker/process dispatch, progress, cleanup, artifact transport, runtime fingerprints.               | Choosing a project's currently selected assets.  |
| Trigger service           | Manual/event/schedule admission, deduplication, overlap and misfire policies.                       | A second DAG execution engine.                   |
| Artifact/lineage services | Durable bytes, metadata, output publication, reference retention and provenance.                    | Success claims before outputs are committed.     |

### 6.2 Shared operation contract

Each adapter has a stable operation ID and version, owning module, configuration schema, input/output port schemas, required capabilities, side-effect classification, cache policy, and resource requirements. It exposes validation and execution through plain TypeScript interfaces independent of React.

Execution receives an explicit project/run/node/attempt identity, immutable resolved configuration, artifact references, parameters, runtime services, cancellation signal, progress/log reporter, and output publisher. It returns typed artifact references and structured diagnostics. For writes, it also accepts an idempotency key and provides reconciliation when the final outcome is uncertain.

Every adapter must document whether it supports cancellation, resume, batching, retries, sample preview, deterministic caching, and fit/apply modes. Missing support is surfaced as a capability restriction. An adapter must never turn an error into an empty successful output.

### 6.3 Existing Jobs integration

Keep `lib/jobs` for queue visibility, bounded work, progress, cancellation controls, and notifications. Give leaf execution jobs a `pipelineRunId`, `nodeId`, and attempt identifier. Add a dedicated pipeline step job kind/dispatcher rather than replacing existing handlers registered by job kind.

The pipeline coordinator remains outside the leaf-job concurrency pool. A parent job must not consume a queue slot while waiting for child jobs from the same pool; several such parents could otherwise deadlock the queue. Parent run rows in Job Centre are summaries driven by the run store.

Completed pipeline history lives in dedicated durable stores, not the current job ring buffer or transient queue. Job retry buttons for pipeline children delegate to the coordinator so they cannot bypass dependency or output-commit rules.

## 7. Module-by-module integration requirements

### 7.1 Projects, asset registry, and workspace

- Add `pipelines` to asset modules and `pipelineDefinition` / `pipelineRun` asset types. Add recipe/snapshot types for fine-tuning, evaluation, code-step configuration, and report snapshots where existing types are insufficient; keep this list centralized.
- Store the graph document and run records in dedicated stores; project assets hold searchable summaries and references. Do not copy all logs or bytes into `StudioProject.metadata`.
- Scope every operation explicitly by `projectId`. Current active-project and singleton dataset-store assumptions must be removed from shared execution paths or guarded by a project execution context.
- For the initial browser runtime, allow panel navigation during runs but block switching/closing the project until its run is cancelled or finished. Offer a concrete cancel-and-switch action. Permit cross-project background execution only after stores and disk handles are fully isolated.
- Mirror definitions and small revision manifests into project files through an acknowledged storage service; do not require CodeEditor to listen for a fire-and-forget event.
- Add reverse dependency lookup. Deleting a referenced asset should offer archive, rebind, or dependent-pipeline repair; do not silently cascade-delete pipelines. Coordinate this with existing Data Hub deletion behavior and blob garbage collection.

### 7.2 Data Hub and Connections

Implement two distinct operations:

1. **Read saved dataset:** resolve a pinned immutable version and selected asset path. This requires no re-import.
2. **Refresh saved source:** execute a persistent source recipe and produce a new dataset version. It records connection/provider identity, file/table/query selection, schema expectations, completeness, and refresh policy.

Source recipes contain stable identity and configuration, not short-lived tokens, live cursor instances, `File` objects, signed URLs, or raw secrets. Resolve authorization at run time. Preserve upstream HF revisions and Kaggle version markers; changing to the latest upstream version is an explicit policy.

Introduce a dataset handle containing project/dataset/version/path, schema, row/byte estimates, completeness (`full`, `sample`, or `unknown`), lineage, and access capabilities. Adapters can request batches, a DuckDB registration, or bounded materialization. Secondary join inputs must use the same exact-version resolver as primary inputs.

Live database reads are not automatically repeatable snapshots. Record the consistency level supported by the connector; require a materialized snapshot for reproducibility-sensitive training. If a source cannot provide a consistent full extract, surface that limitation rather than treating a bounded preview as full data. Renew session tokens without changing source identity; fail clearly when reauthentication is required.

Outputs either create a named dataset or append an immutable version to an explicitly chosen dataset. Dataset publication preserves schema, ML roles, target metadata, source references, and run/node provenance. Avoid resetting the user's active dataset merely because a background output is created.

### 7.3 Saved Data Hub recipes

Reuse `recipeStore`, `executeRecipe` / `applyRecipe`, parameter resolution, and SQL compilation. Extend loader/compile paths to accept resolved input version bindings, including join/union secondary sources, instead of discovering the current version internally.

Snapshot the recipe and parameter values; record the actual execution engine and SQL-folding summary. Move size/memory admission checks before full DataFrame allocation. Current helpers may return a complete output byte array, so keep conservative output limits until chunked output writing is implemented.

Separate execution from publication sufficiently to let the coordinator stage outputs and commit them exactly once. Reusing an output version for a retry must not create a duplicate version or advance the dataset pointer twice.

### 7.4 PrepFlow

Persist a complete graph artifact: nodes, edges, transform IDs/versions, parameters, target metadata, named external input slots, named output nodes, and authoring layout. Separate the layout hash from the executable hash. Adapt existing linear artifacts into one-input/one-output graphs; preserve the old serialization for compatible model-serving paths.

Bind all graph source nodes to pipeline-provided inputs. Allow users to replace the dataset feeding a saved workflow without editing every internal node. Expose only explicitly selected internal parameters at the outer pipeline level.

Add strict execution mode with required-output checks, structured per-node failures, abort propagation, and no reuse of stale preview results. Capture fitted states from fit/transform execution; a `fittedAt` timestamp alone does not establish that reusable fit state exists.

Expose **prepare**, **fit on training partition**, and **apply existing fitted state** as distinct modes. Keep multi-source data preparation separate from the serving transform chain unless a serving adapter can reproduce the joins and their secondary inputs. Materialize joined features or require a versioned lookup input; never flatten away a branch.

### 7.5 Model Builder and training

Use the saved model graph, its training settings, and explicit feature/target bindings. Reuse code generation and validation after extracting shared types from component files where necessary. Freeze generated code and generator version for each executable revision/run.

Add a training service around the TF.js runtime that accepts graph/code snapshots, dataset/split handles, hyperparameters, preprocessing state, seed, artifact destination, and resource limits. Existing manual training should call the same service once it is stable.

Persist a `trainingRun` record at start and update it on success, failure, or cancellation. Collect structured epoch/final metrics from the worker; terminal text parsing must not be the authoritative metrics interface. Validate that the returned artifact is readable and compatible before completing the node.

Support browser storage for trained artifacts and checkpoints, with optional disk mirroring, so downstream steps work without an open folder. Existing disk models need an import/register path with content hashes. Never overwrite a prior model simply because the display name matches.

Only advertise training combinations actually supported by the adapter. Generated PyTorch/Keras/HF scripts are exportable assets, not proof that the corresponding native framework can execute in the browser. Classical algorithms without a compatible model-artifact contract remain metrics/file-producing steps until serialization and inference support are implemented.

### 7.6 Fine-Tune

Create a named `fineTuneRecipe` with base-model reference, dataset/split bindings, feature/label columns, trainable-layer policy, epochs, batch size, learning rate, and output policy. Reuse existing eligibility decisions and code generators.

An in-browser fine-tune step emits a training run, new model artifact, and metrics. Record both base-model and training-data lineage. External script export emits script/requirements/dataset references and is visibly categorized as export. A later native runner can execute supported scripts and import validated results through the same artifact contract.

### 7.7 Evaluation, batch prediction, and quality gates

Add reusable evaluation recipes specifying task, held-out dataset, label/feature mappings, class order, threshold, and metrics. Initially cover supported tabular classification and regression; register other modalities only when data loading, batching, preprocessing, and metrics are implemented together.

Classification outputs should include configured accuracy/precision/recall/F1, confusion matrix, support counts, and optional probability metrics when available. Regression should include configured MAE/RMSE/R² with clear behavior for empty inputs and constant targets. Persist metric definitions and averaging conventions.

Batch prediction reuses inference/preprocessing services but introduces bounded batches, cancellation, stable row identity, and a versioned prediction dataset. Preserve the association between input rows and outputs even when batches complete at different times; do not coerce missing features to zero silently.

A quality gate consumes structured metrics or data-validation reports, evaluates a typed expression, and emits a decision. Missing/NaN metrics fail the gate by default. Comparisons with a baseline require compatible evaluation cohorts and metric definitions. Deployment smoke checks remain separate.

### 7.8 Dashboard / BI

Reuse `DashboardDocument` and its saved report layout. Map its logical dataset slots/widgets to pipeline outputs and exact versions, retaining calculated fields, filters, parameters, bookmarks, and stories. Validate all referenced fields before refreshing.

Extract non-UI aggregation/binding work into a report service. Refresh must invalidate caches by dataset version/hash, not just dataset ID. Produce a durable report snapshot with binding map and computed results or reproducible query definitions. On opening the dashboard, render that snapshot without resolving newer data silently.

Support the existing single main report first. A multi-report library is a separate enhancement. Publishing a successful refresh updates that report's selected snapshot; a failed run preserves its last good snapshot. If the layout was edited during execution, retain the run snapshot and require resolving the layout revision mismatch before replacing the live selection.

### 7.9 Deploy

Save deployment configuration as a reusable asset: model artifact, preprocessing contract, input/output schema, packaging target, smoke-check policy, and output path. Extract export generation from component code where needed.

Initial pipeline support builds and validates packages, browser demos, and the existing supported export forms. Store package hashes and logs and open the result in Deploy. Label a generated wrapper/package as ready to use, not as a running endpoint.

Actual native/remote endpoint promotion is later work requiring a target-specific adapter, health checks, credentials, idempotency, and rollback. Quality-gate approval for a candidate does not imply authorization to publish to an external target.

### 7.10 Code Editor and custom steps

Let users register a saved file as a pipeline step by declaring runtime, named inputs/outputs, parameter schema, dependencies, and side effects. Snapshot the entry file and transitive local dependencies, not just its current path. Resolve unsaved work by saving or explicitly snapshotting the buffer during pipeline preparation.

Provide a small execution context for reading named dataset handles, writing declared artifacts, reporting metrics/logs, and checking cancellation. Python and JS adapters translate that contract into their existing worker protocols. Continue supporting normal scripts in Code; the registered step wrapper supplies the orchestration contract.

Treat arbitrary code as nondeterministic and noncacheable by default. A worker provides execution separation, not a complete security boundary against untrusted code. Imported code is inspected and explicitly trusted before execution; security-sensitive capabilities need enforceable isolation, not a checkbox claiming to block networking.

### 7.11 Copilot, Git, Settings, and resources

- **Copilot:** add structured tools to list reusable assets, read/create/update draft definitions, validate, explain failures, and inspect redacted run summaries. Tools use the same schemas/services as the UI. Run/deploy actions follow existing permission policy. Dataset samples are supplied only through an explicit data-sharing choice; local metadata can often answer configuration questions.
- **Git:** serialize definitions/revisions predictably for readable diffs; store large data/model bytes outside ordinary source diffs and export them deliberately. Never auto-commit or push on pipeline completion. Secrets and machine-specific handles stay out of exported definitions.
- **Settings/account:** reuse credential ownership checks, notification preferences, and relevant plan enforcement. Add default runtime, retention, memory budget, retry bounds, and schedule behavior. Local manual pipelines should not depend on Copilot or a remote account.
- **Resource Monitor:** expose pipeline/node resource estimates and actual measurements where available; coordinate TF.js worker use across Code, Fine-Tune, and Pipelines. Use exclusive GPU allocation by default and bounded CPU/IO concurrency.
- **Extensions:** define a versioned adapter registry for built-in operations now; third-party registration remains disabled until a real extension trust/lifecycle design is available.

## 8. Definition, revision, and artifact model

### 8.1 Core entities

The following are proposed contracts, not claims about types already implemented in the repository.

| Entity               | Essential fields and behavior                                                                                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PipelineDefinition` | Globally unique ID, project ID, name/description/tags, document schema version, mutable draft, published revision reference, created/updated times, archived state.                                          |
| `PipelineRevision`   | Immutable revision ID, definition ID, revision number, executable content hash, nodes/edges, parameter schema, dependency snapshots, required capabilities, creation time. Layout can be stored separately.  |
| `PipelineNode`       | Stable node ID, operation ID/version, asset binding, validated configuration, named inputs/outputs, parameter bindings, resource/retry/timeout/cache policies.                                               |
| `PipelineEdge`       | Source node/port and target node/port, plus a distinct edge kind for data dependency or control condition.                                                                                                   |
| `AssetBinding`       | Project/asset identity, binding policy, expected type, exact dataset version or saved configuration snapshot reference, compatibility constraints.                                                           |
| `AssetSnapshot`      | Immutable content hash, original asset identity/change counter, serialized configuration or source dependency manifest, schema/adapter versions. Large bytes remain external references.                     |
| `PipelineRun`        | Run ID, project/definition/revision IDs, trigger context, resolved input manifest, parameter values, runtime fingerprint, status, timestamps, lease owner/fencing token, output references, failure summary. |
| `NodeRun`            | Run/node IDs, resolved input hashes, status, current attempt, timing, resource estimates/measurements, output commit references.                                                                             |
| `NodeAttempt`        | Attempt ID/number, runtime/job IDs, start/end, error classification, structured metrics, log references, idempotency key, checkpoint and reconciliation information.                                         |
| `ArtifactReference`  | Project/asset/version/path or content-hash reference, artifact kind, schema, size/row count, completeness, producer run/node, availability and retention state.                                              |
| `PipelineTrigger`    | Definition revision reference, trigger kind/configuration, enabled state, assigned runtime, next due time, overlap/misfire policy, last observation and admission key.                                       |
| `RunEvent`           | Run/node/attempt IDs, monotonic sequence, timestamp, event type, bounded structured payload. Used for diagnostics and reconciliation, with persisted current-state records.                                  |
| `IncrementalState`   | Source/destination identity, committed watermark/tie-breaker or partition manifest, configuration hash, last committed run. Required only for incremental adapters.                                          |

Separate user display names from machine IDs. All persistent lookups must verify project ownership. Where existing assets use fixed IDs such as the main report, resolve through project identity and snapshot hashing rather than assuming global uniqueness.

### 8.2 Binding and revision policies

Use two primary policies:

- **Pinned:** execute the saved dataset version or immutable configuration/code snapshot. This is the default when a user adds existing work.
- **Latest at run admission:** resolve a selected logical dataset's latest ready version once when the run is admitted; persist that resolution. Do not re-resolve halfway through execution.

Source refresh nodes are different: their output version is unknown until the source step completes. Downstream bindings refer to that node output, and the committed output is added to the run manifest. Replaying a completed run normally reuses the captured snapshot; deliberately re-fetching a live source creates a new run with new provenance.

Pin executable recipes, model graphs, code, and report layouts in a published revision. Source-module edits produce an update indication in the pipeline draft, followed by validation and a new published revision. Schedules target published revisions; they never execute unsaved changes.

A manual draft run first persists an immutable revision marked as an ad hoc run revision. Parameter overrides are validated and recorded separately. Retain original snapshots even when the owning module's mutable asset changes. A run cannot promise exact replay if an external source or artifact has been removed; show availability explicitly.

### 8.3 Typed ports and schemas

Start with `Dataset`, `DatasetPartitions`, `FittedPreprocessing`, `ModelArtifact`, `MetricSet`, `ValidationReport`, `PredictionDataset`, `ReportSnapshot`, `FileSet`, `DeploymentPackage`, and `Decision` artifact kinds. Runtime worker handles are internal and never appear in serialized edges.

Port compatibility includes artifact kind, modality, column names/types/nullability, feature order, target labels, partition identity, preprocessing identity, and completeness. A graph-level type match is necessary but not sufficient: perform schema validation again after each runtime output is produced.

Do not restrict all Data Hub formats to tabular rows. Dataset handles can point to file trees, media manifests, and annotation assets; each adapter declares supported modalities. An unsupported media-training combination should explain the missing capability and still allow non-ML data/export operations.

### 8.4 Parameter model

Support strings, numbers, booleans, enums, column selections, dataset/model references, dates/time windows, and secret references. Provide defaults, validation, descriptions, and an explicit allowlist of overridable configuration fields. Precedence is: saved configuration → declared pipeline bindings → validated run overrides. Reject unknown parameters and type mismatches.

Reuse Data Hub parameter resolution where compatible, but do not interpolate arbitrary strings into SQL, shell commands, or executable code. Runtime-specific binders must use safe value/identifier handling. Secrets are resolved in memory and redacted from manifests and logs.

### 8.5 Node catalogue

| Group             | Operations                                                                              | Release boundary                                                               |
| ----------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Sources           | Read saved dataset/version; load saved model; expose registered file set.               | First vertical slice for datasets; model/file sources with their adapters.     |
| Preparation       | Apply Data Hub recipe; execute saved PrepFlow; partition data; fit/apply preprocessing. | Complete Web release; partitions and fit/apply before training.                |
| Validation        | Schema/constraint checks; data-quality report; assert metric threshold.                 | Data checks in first slice; metric gates with evaluation.                      |
| Code              | Run registered Python, JS, or TF.js step.                                               | Complete Web release within supported runtimes.                                |
| ML                | Train saved graph; eligible fine-tune; evaluate; batch predict.                         | Complete Web release with explicit task/modality support.                      |
| Outputs           | Materialize dataset/version; refresh report; save files; build deployment package.      | First slice for dataset/report; remaining outputs with corresponding adapters. |
| Control           | Conditional branch; merge compatible selected branches; stop/fail with message.         | Complete Web release; no arbitrary loops.                                      |
| Source automation | Refresh connection/URL/Kaggle/HF recipe; changed-source check.                          | Follow-on connector coverage, after consistent extraction is verified.         |
| Data engineering  | Incremental extract; warehouse append/upsert; refresh view.                             | Follow-on warehouse milestone.                                                 |
| Composition       | Nested pipeline; bounded parameter sweep.                                               | Later, with recursion prevention and expansion/resource limits.                |

Triggers are definition-level configuration, optionally shown as a visual start marker. They are not ordinary data nodes and do not consume a compute slot.

## 9. Execution, failure, and recovery semantics

### 9.1 Admission and validation

Before execution:

1. Acquire the project/run ownership lease and freeze the selected revision/parameters.
2. Resolve all available static dependencies into immutable references; check missing/deleted/archived/unrestored assets and credentials.
3. Validate graph acyclicity, unique IDs, operation versions, required ports, declared outputs, and schema compatibility.
4. Check runtime capabilities, disk permissions if required, network availability, completeness, and resource budget.
5. Validate fit/apply/split ordering and any declared deployment gate dependency.
6. Persist the run and its resolved plan before scheduling executable nodes.

Some validation is necessarily deferred until a refresh or upstream computation produces its schema. Record that as a pending runtime check, not as proof of compatibility. Validation must not execute custom code or mutate outputs.

Separate **validate**, **sample preview**, and **run**. Preview may execute supported read/transform adapters on an explicit sample, but it must not publish datasets, deploy, or update incremental cursors. Preview outputs never populate a full-run cache.

### 9.2 DAG and control-flow behavior

- Execute a node when all required input artifacts have committed and all required control conditions are satisfied.
- Begin with conservative sequential heavy-compute execution; enable independent branches concurrently under a shared resource budget.
- Preserve explicit port ordering for joins and unions. Reject ambiguous multi-input bindings.
- Reject cycles. A disabled node only bypasses its input when that operation declares a compatible identity behavior; disabling a training or multi-input node cannot magically produce its output.
- Conditional branches mark unchosen nodes `skipped`. A normal data join still requires every declared input. A dedicated branch-merge operation may accept exactly one selected compatible input.
- Required upstream failure blocks downstream nodes. Default policy stops launching unrelated pending work after a terminal failure and cancels running siblings where safe. An explicit best-effort policy may let independent branches finish, but the run still records failed required outputs.
- Quality-gate rejection produces a distinct `gated` run outcome when required promotion/package work is withheld. It is distinguishable from infrastructure failure and from an intentionally skipped optional branch.

### 9.3 States

| Record               | States                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pipeline run         | `queued`, `validating`, `running`, `cancelling`, `succeeded`, `succeeded_with_warnings`, `gated`, `failed`, `cancelled`, `interrupted`, `blocked`.      |
| Node run             | `pending`, `ready`, `running`, `retry_wait`, `succeeded`, `cached`, `skipped`, `blocked`, `failed`, `cancelled`, `interrupted`, `needs_reconciliation`. |
| Artifact publication | `staging`, `committed`, `abandoned`; these map onto or extend existing dataset readiness states deliberately.                                           |

`Blocked` describes a missing capability, authorization, dependency, or explicit upstream cause and includes a reason. Pre-run blocks can be resolved and revalidated. Terminal historical results are preserved; resume/retry creates a linked execution segment or child run with new attempts rather than erasing the previous evidence.

Progress is based on declared work units where known. Unknown-duration training/queries show indeterminate progress; do not infer a trustworthy total from graph node count alone.

### 9.4 Output commit protocol

1. Allocate an output identity and stable logical idempotency key before attempting the operation.
2. Write bytes to staging/content-addressed storage; verify readability, expected schema, size, and hash.
3. Commit output metadata, producer provenance, node completion, and any logical pointer/watermark updates in one durable IndexedDB transaction where they share that database.
4. Update in-memory stores and project asset projections from the committed result. Repair those projections on reload if interrupted between persistence and notification.
5. Publish events and notify other modules only after commit. Clean abandoned staging data later after reference checks.

OPFS/disk bytes and IndexedDB metadata cannot be assumed to share an atomic transaction. Use staged writes plus a recoverable commit journal; retain referenced blobs until commit reconciliation completes. External sinks need their own idempotency and reconciliation logic and cannot inherit a false exactly-once guarantee from local metadata.

The transaction boundary is normally one node/output group, not the entire pipeline. Successfully committed upstream outputs remain available when a later step fails. Report/deployment publication steps can depend on all required validations to avoid exposing partial results. Explain any already committed effects when a run is cancelled.

### 9.5 Retry, cancellation, and timeout

Retry only classified transient failures: interrupted network reads, temporary source availability, or explicitly retryable runtime initialization. Use bounded exponential backoff with jitter and a visible attempt limit. Schema errors, missing columns, invalid code, unsupported runtimes, and quality-gate rejection require correction rather than automatic repetition.

A retry uses the same frozen input bindings and logical output idempotency key. A new independent run receives a new key. Do not automatically retry arbitrary side-effecting code; uncertain sink outcomes enter `needs_reconciliation` before another attempt is admitted.

Cancellation stops new nodes, aborts cancellable fetch/query work, and interrupts or terminates the worker when cooperative cancellation is unavailable. Settle all outstanding promises and release buffers, tensor objects, handles, and resource leases. Enforce per-node timeout through the same path. Record whether cancellation was requested, acknowledged, or interrupted by a crash.

### 9.6 Reload, tab ownership, and project lifecycle

Persist before work starts and at meaningful state/commit boundaries; debounced UI autosave is insufficient for run recovery. Reload changes unfinished execution to `interrupted` unless a still-live runner can prove ownership. Offer restart from a safe committed boundary, not a claim that an arbitrary worker stack resumed.

Use the existing project lock as the first ownership boundary, and add durable run ownership with an increasing fencing token. A late result from an expired owner must not commit. For runtimes lacking a reliable cross-tab locking primitive, disable automated scheduling/concurrent ownership and use a clearly restricted single-session mode.

Only one browser session executes a given project initially. On lock loss, stop scheduling and fence commits. Archive/delete actions on running pipelines must cancel/settle first. Project deletion must account for referenced run records and artifacts through the existing deletion/storage lifecycle.

### 9.7 Caching and selective reruns

A cache key includes operation/adapter version, executable configuration hash, input content/version hashes, resolved parameters, preprocessing state, seed, code dependency hash, and relevant runtime fingerprint. Layout changes do not invalidate execution caches.

Cache only adapters declared deterministic and side-effect-free. Do not cache training, live refresh, external writes, or arbitrary user code by default. Validate artifact existence and schema on a hit. Keep sample and full-data keys separate.

“Run from here” requires valid exact upstream artifacts or executes missing ancestors. “Retry failed work” reuses committed upstream results from the original run; “run with latest inputs” resolves a new manifest and invalidates affected descendants. Cache sharing remains project-local initially.

## 10. ML correctness and reproducibility

### 10.1 Partition and preprocessing contract

Current split transforms can label rows with a split column; this is not sufficient by itself to guarantee correct training isolation. Add a partition artifact with explicit train/validation/test row identities or materialized versions, split method, seed, target, and optional group/time constraints.

The required sequence is:

1. Perform declared stateless preparation and source joins.
2. Define partitions using a validated split policy.
3. Fit imputation/scaling/encoding/feature-selection state on training data only.
4. Apply the same fitted state to validation/test and later inference inputs.
5. Apply training-only operations such as oversampling only to the training partition.
6. Train, then evaluate on the explicitly held-out partition.

Do not infer that all cleaning is stateless: statistic-based imputation, rare-category thresholds, PCA, and target-dependent transformations need fit policies. Target encoding requires an appropriate training-fold strategy; ordinary full-training fitting can still leak within training. Reject a supported-claim until each transform's semantics are validated. Never include split labels, row IDs, or target columns as model features by accidental inference.

Users can reuse an existing prepared dataset for analytics. If its prior preprocessing was fitted across the evaluation cohort, show that provenance and do not describe the resulting evaluation as leakage-free.

### 10.2 Model contract

Bundle or reference model topology/weights, ordered feature schema, class mapping, preprocessing fit state, tokenizer/image/audio configuration where applicable, training recipe, and originating run. Apply preprocessing exactly once: an evaluation/prediction adapter must distinguish raw input from data already transformed by that same fitted-state hash.

Existing TF.js checkpoints store weights/topology without complete optimizer state. Preserve that limitation in resume behavior and run metadata; a warm start is not a bit-exact continuation. Training with no durable artifact must fail a node whose declared output is a model, even if epochs completed successfully.

### 10.3 Reproducibility manifest

Capture input versions and hashes, upstream source revision/consistency, schema/ML-role snapshots, split membership, all hyperparameters, seeds, model/code snapshots, adapter/generator/runtime versions, relevant backend/hardware, dependency manifest, and output hashes. Record whether a source was sampled or fully materialized.

Different GPU backends or numerical implementations may yield different model results. Distinguish “same recorded configuration and inputs” from guaranteed numerical identity. Detect seed support per adapter and mark operations with uncontrolled randomness. A reproducible run should remain inspectable even when its original runtime is no longer available.

## 11. Scheduling and event-driven automation

### 11.1 Runtime capability matrix

| Capability                                 | Web Studio session                                                                          | Future desktop/local runner                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Manual execution                           | Supported once adapters are implemented.                                                    | Supported through equivalent contracts.                                        |
| Continue when another Studio panel is open | Yes; execution is independent of panels.                                                    | Yes.                                                                           |
| Execute while project is switched          | Initially blocked during active runs; future isolation work required.                       | Requires project-scoped runner contexts.                                       |
| Run while browser/app is closed            | No browser guarantee; not an offered Web feature.                                           | Only with an installed, running background service and accessible project.     |
| Wall-clock schedule                        | Best effort while the owning project session is running; handle delayed/missed occurrences. | Durable schedule service, subject to machine availability.                     |
| Dataset-version event                      | After committed project events in the active session.                                       | Durable event consumption.                                                     |
| Arbitrary local file watching              | No general reliable watcher in the initial Web module.                                      | Native watcher with debounce and file-stability checks.                        |
| Incoming webhook / database CDC            | No browser-resident listener.                                                               | Requires a reachable authenticated service or connector-specific subscription. |
| PyTorch/native Python/CUDA                 | Not provided by the existing Web workers.                                                   | Requires verified desktop execution/environment integration.                   |

Do not implement a cron promise by placing timers in a Next.js route handler or by assuming service workers keep long-running ML jobs alive. The browser UI should say **“Runs while this project is open.”** Closing the session leaves durable due times and interrupted-run evidence, not an imaginary background process.

### 11.2 Trigger configuration and policy

First expose manual triggers, simple intervals/daily schedules, and committed dataset-version events. Add cron syntax when timezone and misfire behavior are tested. Store IANA timezone, schedule expression, next due UTC instant, enabled revision, assigned runtime, and overlap policy.

Define daylight-saving behavior: run once for a repeated local occurrence, and apply the selected misfire policy to a nonexistent local time. Show upcoming times before enabling. Persist due occurrences and unique admission keys so two tabs/reconnects cannot enqueue the same scheduled event twice.

Default overlap policy is **skip while a run is active**; offer **queue one latest occurrence**. Parallel overlap is opt-in only when output destinations and resource limits allow it. Default restart/misfire policy skips missed occurrences and displays the missed count; optional catch-up runs the latest missed occurrence once. Backfills are separately requested, bounded runs with explicit time-window parameters.

For dataset events, deduplicate by trigger/version identity, debounce rapid imports, and trigger only after output commit. Record causation/root event IDs and reject recursive trigger cycles. A pipeline updating its own input must not create an infinite refresh loop. If an event arrives during an active run, apply the configured overlap policy rather than silently dropping state.

Trigger admission and creation of its corresponding run are transactional. Disabling a trigger prevents future admission; it does not silently cancel a running job. Imported triggers start disabled until their inputs, runtime, and credentials are bound and the user enables them.

## 12. Incremental ingestion and local warehouse roadmap

Warehouse behavior is a later extension built on the same dataset/version/artifact system. Existing DuckDB query support does not by itself constitute a durable warehouse catalogue or incremental scheduler.

### 12.1 Warehouse representation

Add a project catalogue of named tables and views. Initially, table snapshots are manifests of immutable Parquet partitions stored through existing blob storage; DuckDB reads/query execution remain reusable infrastructure. A logical table pointer identifies its current committed manifest. Views store versioned SQL plus dependencies and refresh policy. Native persistent database files can be added behind a storage adapter after compatibility testing.

Expose warehouse outputs in Data Hub and make them valid Dashboard/pipeline sources. Track schema, partitioning, primary/upsert keys, freshness, last successful refresh, bytes, and producing run. Keep stale-but-readable data available when refresh fails.

### 12.2 Incremental policy

Each incremental source declares a stable ordering/watermark and tie-breaker, or an explicit file/partition manifest strategy. Persist lower/upper bounds per run. A timestamp alone is insufficient when multiple records share that timestamp; use a composite key and a bounded overlap/deduplication policy for late arrivals.

Support append first, then keyed upsert. Make duplicate handling, tombstones/deletes, late data, timezones, schema evolution, and destination key collisions explicit. Additive nullable columns may be allowed by policy; incompatible type changes block refresh. Sources without dependable incremental semantics use a full refresh.

Commit destination manifest and watermark together only after required output validation. Retries use the same source window and output idempotency key. A failure before commit cannot advance the watermark. Backfills use separate windows/state so they do not accidentally skip future production records.

### 12.3 Memory and storage controls

Bound input batches, in-flight partitions, query result materialization, and export output size. Existing helpers that return full `Uint8Array` results need chunked/partitioned successors for larger warehouse jobs. Add compaction as a separate maintenance job, preserve referenced older manifests, and integrate quota checks and garbage collection. Do not promise arbitrary dataset sizes solely because an operation runs through DuckDB.

## 13. Persistence, portability, and retention

### 13.1 IndexedDB and browser storage

Add stores for pipeline definitions, revisions, immutable asset snapshots, runs, node attempts, run events, triggers, admission keys, and later incremental state. Index runs by project/time, definition/time, and status; index attempts/events by run/node/sequence. Use compound project keys where IDs are not globally unique. Keep large logs, metrics series, model weights, and generated files in blob storage referenced by small records.

`lib/idb/schema.ts` currently declares database version 1. Introduce a real versioned migration, including blocked-upgrade/version-change handling for open tabs. Preserve existing projects, datasets, recipes, jobs, and model formats. Test upgrading a populated database and reopening it without rerunning the migration.

Reuse dataset/blob repositories and extend their transaction interfaces where output publication needs to update several stores atomically. Do not make duplicate pipeline-only copies of datasets. Pin source/producer artifacts through explicit reference records so garbage collection can distinguish a pipeline dependency from an unreferenced temporary blob.

### 13.2 Project-folder representation

Proposed logical layout:

```text
.dlway/
  project.json
  pipelines/
    <pipeline-id>/
      definition.json
      revisions/<revision-id>.json
  snapshots/<content-hash>.json
  runs/<run-id>/
    manifest.json
    metrics.json
    logs.jsonl
```

Mirror definitions/revision manifests by default for disk-backed projects. Make large run logs/artifact copying configurable and acknowledge completed writes. Preserve existing `models/`, `checkpoints/`, dataset, and visualization conventions through adapters rather than moving old files silently. Deterministic key ordering and stable IDs make diffs useful; runtime timestamps belong in run records, not executable content hashes.

Browser-only projects retain equivalent logical records in IndexedDB/OPFS. Desktop portability is based on documented formats and manifests; do not claim that copying a browser handle or OPFS key makes a project portable.

### 13.3 Export/import

Offer **definition only** and **self-contained workflow package**. Definition-only exports include dependency requirements and report missing bindings on import. Self-contained packages include executable revision, configuration/code snapshots, selected dataset versions, model artifacts, and optional run evidence, subject to availability and size limits.

Extend the existing bundle format with an explicit version and pipeline entries while preserving dataset-only imports. Traverse the full dependency closure, deduplicate by content hash, and remap all project/asset/revision/node-output references when importing as a copy. Validate hashes, schema versions, paths, archive sizes, and dangling references before committing.

Exclude secrets, bearer tokens, signed URLs, absolute local paths, runtime leases, and usable disk handles. Replace connection identities with rebinding slots when crossing environments. Imported schedules are disabled, and code is not executed on import. Exported current source references do not substitute for unavailable private dataset bytes; disclose what the package actually contains.

### 13.4 Retention and deletion

Provide separate policies for run summaries, detailed logs, intermediate outputs, checkpoints, and reusable cache. Start with a conservative default of retaining the most recent 30 completed runs per pipeline, plus explicitly pinned runs, published revision dependencies, and artifacts still used by other modules; make the policy configurable and show storage impact before cleanup.

Garbage collection must trace published revisions, active runs, retained run manifests, selected report/deployment snapshots, datasets/models, and incremental manifests. Run-record expiry alone cannot delete a model still selected in Deploy. After deliberate artifact deletion, historical runs retain metadata and display “artifact removed” rather than pretending they can still replay.

## 14. Definition/code view and native execution seam

### 14.1 Honest visual/code synchronization

Use a validated JSON definition as the canonical pipeline representation. The visual editor and editable definition view update the same schema, including asset bindings and parameters. Show parse/validation errors without destroying the last valid graph; preserve layout metadata across definition edits.

Offer generated, readable execution code/manifests for inspection and export where adapters support them. Keep generated files distinct from user-authored code steps. Editing arbitrary generated Python or JS does not imply the graph can be reconstructed; unsupported reverse edits become an explicit custom-code step or an independent file.

This provides a useful dual view immediately while avoiding a promise of general bidirectional Python synchronization that the current codebase does not establish. SQL/recipe code support can reuse existing parsers/generators only for the syntax they actually support.

### 14.2 Native runner interface

Define a transport-independent contract for capability discovery, plan submission, input upload/resolution, progress/event subscription, cancellation, artifact retrieval, and status/recovery. Every request carries project/run identity and a protocol version. Authentication and local filesystem scope are explicit when crossing a process boundary.

Native adapters must report framework/runtime versions, environment/dependency identity, supported modalities, CPU/GPU capability, available storage, and cancellation/checkpoint behavior. Do not automatically send a browser-local dataset to a remote machine; transferring inputs is a deliberate runtime selection with a visible data destination.

Audit `DLWAY-IDE` before committing native milestones. Confirm access to its real Python/ML execution services, environment handling, storage format, and background-service lifecycle. The backlog's existing native PyTorch support may be reusable, but does not establish an unattended pipeline scheduler or Web/desktop asset parity.

## 15. Proposed implementation structure

Keep the orchestration core outside components and let existing module code supply adapters. Suggested locations:

| Location                               | Proposed responsibility                                                                                         |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `components/studio/Pipelines.tsx`      | Lazy-loaded view entry point.                                                                                   |
| `components/studio/pipelines/`         | Library, editor, asset picker, inspector, validation, run history/detail, trigger controls.                     |
| `lib/pipelines/types.ts`, `schemas.ts` | Serializable domain types and runtime validation.                                                               |
| `lib/pipelines/definitions/`           | Draft/revision CRUD, executable hashing, snapshots, migrations, import/export.                                  |
| `lib/pipelines/assets/`                | Asset catalogue, exact-version resolution, dependency closure, deletion impact.                                 |
| `lib/pipelines/graph/`                 | DAG compilation, port/schema validation, execution-plan creation.                                               |
| `lib/pipelines/runtime/`               | Coordinator, state transitions, attempt management, leases, cancellation, resource admission.                   |
| `lib/pipelines/adapters/`              | Data Hub, recipe, PrepFlow, code, training, fine-tune, evaluation, inference, reports, deployment operations.   |
| `lib/pipelines/runs/`                  | Durable history, events, logs, metrics, recovery, cache references.                                             |
| `lib/pipelines/triggers/`              | Schedule evaluation, dataset events, deduplication, overlap/misfire admission.                                  |
| `lib/runtime/`                         | Shared non-React worker clients and runtime capability discovery, extracted incrementally from hooks.           |
| `lib/artifacts/`                       | Shared model/file persistence and acknowledged publication helpers where existing storage needs generalization. |
| `lib/pipelines/warehouse/`             | Later catalogue, partition manifests, incremental cursors, compaction.                                          |
| `__tests__/lib/pipelines/`             | Contract, persistence, graph, recovery, adapter, trigger, and migration tests.                                  |

The exact file split can follow implementation size; these boundaries matter more than the filenames. Avoid prematurely rewriting all existing stores. Introduce services behind existing module actions, prove parity, then move execution ownership out of components.

Add the new view to `StudioView`, navigation, commands, project-open gating, and visited-view handling in `app/studio/page.tsx`. Follow the installed Next.js guides for client boundaries and lazy loading. Keep workers, TF.js, DuckDB, parsers, and Monaco out of the initial pipeline-library bundle until needed, and preserve `check:bundle-discipline`.

## 16. Phased delivery backlog

The current backlog describes a small team and ongoing stabilization work. Use vertical slices and acceptance gates rather than a large simultaneous rewrite. These phases are dependency-ordered work packages; calendar estimates should follow the first extraction/migration spike and be reconciled with existing sprint commitments.

| Phase                                       | Work packages                                                                                                                                                                                                                             | Depends on                                                                         | Exit evidence                                                                                                                                                       |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0 — Contracts and integration spike**    | Inventory actual saved-asset shapes; verify two-source PrepFlow persistence strategy; spike non-React TF.js execution and browser model save; define versioned types, capability matrix, strict adapter contract, and migration fixtures. | None.                                                                              | A saved recipe executes headlessly against an exact version; a worker returns an acknowledged durable model artifact; an existing project fixture remains readable. |
| **P1 — Storage, resolver, and coordinator** | Add definition/revision/run stores and migrations; project-scoped resolver; snapshot storage; DAG validation; durable attempts/commits; leases, cancel/recovery; Jobs integration.                                                        | P0.                                                                                | A small fixture DAG succeeds, fails, cancels, and recovers without duplicate outputs or active-UI dependencies.                                                     |
| **P2 — Data-to-dashboard vertical slice**   | Pipeline library/editor and picker; saved dataset/recipe adapters; complete PrepFlow graph save/strict run; quality validation; dataset publication; report binding/snapshot service; source-module entry points.                         | P1.                                                                                | Reuse real existing data/prep/report work, reload, rerun, inspect lineage, and preserve the prior report when validation fails.                                     |
| **P3 — ML and Code integration**            | Registered code steps; structured worker metrics; training service; model storage migration/registry; partition and fitted-state contracts; fine-tune recipes; evaluation and batch prediction; deployment configuration/package adapter. | P2; fit/apply and durable artifacts are mandatory prerequisites for ML completion. | Saved graph → correctly partitioned training → evaluation → predictions/report → validated package, all independent of open panels.                                 |
| **P4 — Complete Web release hardening**     | Revision adoption/diffs, full dependency export/import, safe selective reruns/cache, browser-session schedules, dataset triggers, retention, notifications, Copilot tools, accessibility and performance verification.                    | P3; triggers also require P1 recovery/ownership.                                   | All first-release acceptance criteria below pass; schedules are explicitly session-bound; imported workflows cannot auto-run.                                       |
| **P5 — Source automation and warehouse**    | Complete refresh recipes for validated connectors, consistent full extracts, bounded incremental loading, local catalogue, append/upsert and view refresh, watermark/manifest commits, compaction.                                        | P4.                                                                                | Repeated and interrupted incremental loads produce neither gaps nor duplicate committed records; BI uses committed warehouse snapshots.                             |
| **P6 — Native/unattended runtime**          | Audit desktop code; implement native adapters and environment binding; durable background service, native watchers, authenticated trigger endpoints where needed, health/reconnect and shared-format tests.                               | Contracts from P0/P4 plus verified desktop prerequisites.                          | A scheduled pipeline runs while the UI is closed, survives service restart, and opens its outputs in the same project format.                                       |
| **P7 — Advanced composition and promotion** | Nested pipelines, parameter sweeps, run comparisons at scale, target-specific endpoint promotion/rollback, additional output connectors and modality adapters.                                                                            | Relevant runtime and artifact support from earlier phases.                         | Each added capability passes its own cancellation, lineage, reproducibility, and idempotency tests.                                                                 |

### 16.1 First implementation tickets

| ID       | Ticket                                                   | Acceptance                                                                                                       |
| -------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| PIPE-001 | Define schemas and reusable-asset catalogue.             | Catalogue distinguishes executable configuration, historical runs, models, and unavailable/unsupported assets.   |
| PIPE-002 | Add explicit dataset-version resolver.                   | Primary and secondary inputs resolve the requested version despite newer versions or a changed active dataset.   |
| PIPE-003 | Persist full PrepFlow graph and strict execution result. | A saved two-source join reloads with both branches and fails if any required output is unresolved.               |
| PIPE-004 | Extract shared worker/runtime client.                    | A supported operation runs with CodeEditor never mounted, then cancels and releases its worker cleanly.          |
| PIPE-005 | Add browser model-artifact persistence.                  | Training in a browser-only project produces a reloadable model available to inference and Fine-Tune.             |
| PIPE-006 | Migrate IDB and add durable run/attempt records.         | Existing populated fixtures upgrade; completed and interrupted runs survive reload.                              |
| PIPE-007 | Implement staged output commit and reconciliation.       | Crash at each commit boundary neither exposes incomplete output nor creates duplicate dataset versions on retry. |
| PIPE-008 | Build minimal library/editor and existing-asset picker.  | User can create, save, validate, and run a pipeline without editing JSON.                                        |
| PIPE-009 | Add report snapshot bindings.                            | Refresh uses exact upstream versions and invalidates stale dataset-ID-only caches.                               |
| PIPE-010 | Add fit/apply and explicit partition contracts.          | Sentinel test data proves evaluation statistics cannot affect training fit state.                                |

### 16.2 Release completion criteria

The complete Web module is ready when:

1. Users reuse existing saved assets from every supported functional module; unavailable integrations explain the missing capability.
2. All declared adapters work through shared services, with no requirement to visit the source panel first.
3. Definitions, dependencies, completed runs, artifacts, and diagnostics survive reload.
4. Exact data/configuration versions are visible and actually honored during execution.
5. Real training, evaluation, and fine-tuning are distinguished from script generation and smoke validation.
6. Both browser-only and disk-backed projects can persist the outputs required for their supported workflows.
7. Cancellation, transient retry, tab ownership, interrupted-run recovery, and output reconciliation are verified.
8. Output datasets, predictions, models, report snapshots, and packages open in the existing modules with lineage.
9. First-release schedules/events respect the owning session, deduplicate admissions, and handle missed occurrences visibly.
10. Workflow packages round-trip with reference remapping, secret exclusion, and disabled imported triggers.
11. Existing module workflows pass regression checks and heavy dependencies remain lazily loaded.
12. The five example journeys in section 4 have reproducible acceptance fixtures and documented runtime limits.

## 17. Validation and test strategy

Use the existing Vitest and fake IndexedDB setup for pure logic, persistence, and adapter contracts. Add browser-level tests or a documented browser harness for real workers, OPFS, directory permissions, multi-tab behavior, and navigation; the current Node test environment alone cannot prove those integrations.

### 17.1 Unit and contract coverage

- Graph validation: cycles, dangling ports, incorrect artifact kinds, missing configuration, disabled-node rules, conditional branches, and required outputs.
- Parameters/snapshots: deterministic hashes, layout-only changes, precedence, unknown keys, source dependency closure, revision immutability, and migrations.
- Dataset resolution: pinned versus latest-at-admission, secondary inputs, deleted/archived versions, complete versus sampled data, schema drift, and remote revision identity.
- Every adapter: success, missing capability, invalid schema, cancellation, timeout, retry classification, artifact publication, cleanup, and project isolation.
- ML: deterministic split membership where supported, no target/split feature leakage, train-only fit/resampling, exactly-once preprocessing application, compatible evaluation baseline, missing metric handling, model-save failure, and warm-start metadata.
- Triggers: timezone boundaries, duplicate events, missed intervals, overlap policies, recursive event prevention, ownership transfer, and transactional admission.
- Retention/export: referenced blobs survive GC, dependency closure/remapping, unsupported package versions, absent secrets/tokens, and trigger disablement after import.

### 17.2 Failure-injection and persistence tests

Simulate quota exhaustion, revoked disk permission, expired connection token, a lost worker, tab closure, browser reload, lock loss, stale owner completion, and a crash between byte write and metadata commit. Inject sink timeouts after a write may have succeeded; verify reconciliation occurs before retry. Successful upstream outputs must remain inspectable after downstream failure.

Test a database upgrade with a second tab open, partially migrated legacy assets, and cancelled import. Historical model/data formats remain readable. An incompatible future definition version should produce an actionable error without partial execution.

### 17.3 End-to-end acceptance scenarios

| Scenario                                               | Required result                                                                                                            |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Existing airline/airport data + reusable join + report | Both input versions are recorded; joined output is complete; the existing report layout receives the new binding.          |
| Existing tabular classification graph + dataset        | Split and preprocessing provenance are saved; model artifact reloads; evaluation/prediction outputs appear in the project. |
| Source module edited during a run                      | In-flight results retain the old snapshot; a new draft shows an available update.                                          |
| New dataset version arrives                            | Pinned pipeline stays unchanged; latest-at-admission pipeline selects it only on a new run.                                |
| Run without opening Code/PrepFlow/Dashboard first      | The same outputs are produced through shared services.                                                                     |
| Browser-only training without folder access            | Model bytes persist locally and are usable by downstream nodes after reload.                                               |
| Gate rejects a candidate                               | Candidate and metrics are retained; package/promotion steps are withheld; prior selection remains intact.                  |
| Reload during a write                                  | Run is interrupted/reconciled; retry neither duplicates output nor consumes a newer input unexpectedly.                    |
| Second tab attempts the same project schedule          | Only the owner admits/commits the occurrence; stale completions are rejected.                                              |
| Export and import into another project                 | IDs/dependencies are remapped, missing connections are shown, and code/triggers do not execute automatically.              |
| Incremental source replay, later milestone             | The same source window commits once; watermark advances only with output; late data follows policy.                        |

Use small existing fixtures such as `tests/datasets/airlines.csv`, `airports.csv`, `iris-data.csv`, and `titanic.csv`, supplemented with purpose-built edge-case fixtures. Keep GPU correctness assertions tolerant to documented numerical variation; use deterministic CPU fixtures for state-machine tests.

### 17.4 Performance and regression checks

Measure editor interaction on a 100-node representative graph, log/history rendering with thousands of records, peak memory per data adapter, worker cleanup across repeated runs, and startup bundle changes. Establish measurements in P0/P2 before fixing device-specific targets; require no unbounded main-thread data conversion and no growing retained tensors/workers across repeated runs.

Run focused tests during each work package, then the existing relevant project/dashboard suites, `npm run check:bundle-discipline`, lint/type checks, and production build before a release candidate. Repeat broader tests after meaningful new changes, not merely to accumulate test runs. These are implementation requirements; writing this plan does not require running application tests.

## 18. Risks, decisions, and scope controls

| Risk                                                             | Mitigation / release gate                                                                                    |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Orchestration becomes a duplicate implementation of each module. | Shared service extraction, thin adapters, and manual-module parity tests.                                    |
| Hidden active-project/dataset state contaminates a run.          | Explicit execution context, exact-version resolver, project-switch restriction until isolation is complete.  |
| A graph looks saved but is not executable after reload.          | Immutable dependency snapshots, full PrepFlow persistence, and cold-start acceptance tests.                  |
| Dataset previews are mistaken for full data.                     | Completeness metadata, pre-materialization limits, explicit sampling, and full-extract validation.           |
| Training reports success without a usable model.                 | Acknowledged durable artifact storage and validation before node success.                                    |
| Broad ML support is implied by the presence of a code generator. | Runtime/task/serialization capability registry with tested supported combinations.                           |
| Background browser scheduling is oversold.                       | Session-bound language and a separate native-service milestone.                                              |
| Refresh loops or duplicate outputs occur.                        | Trigger causation, admission deduplication, fencing, stable idempotency keys, and staged commits.            |
| Run retention exhausts browser storage.                          | Quota admission, bounded logs, reference-aware GC, explicit retention and archive paths.                     |
| Data reaches a remote provider unexpectedly.                     | Runtime/source network disclosure, existing authorization checks, no implicit Copilot sample sharing.        |
| Arbitrary code is falsely described as securely sandboxed.       | Trusted-code model for current workers; enforceable isolation required for stronger guarantees.              |
| Exported packages miss dependencies or include credentials.      | Closure traversal, hash verification, sanitization, reference remapping, and package tests.                  |
| Desktop work is planned against unverified parity.               | Separate repository audit and a versioned runtime/storage contract before implementation commitments.        |
| Scope overwhelms the current team.                               | Deliver P2 as a usable vertical slice; complete the ML lifecycle before advanced warehouse/native expansion. |

### 18.1 Recommended defaults for implementation

- Project-scoped workflows; manual execution first; browser runtime first.
- Saved configuration/code snapshots pinned; dataset inputs pinned unless latest-at-admission is selected.
- Full-dataset semantics by default; explicit sample outputs carry a sample label through downstream artifacts.
- One heavy compute/GPU operation at a time initially; configurable bounded IO concurrency.
- No automatic retries for arbitrary code or uncertain external writes.
- Dataset/report/model outputs are immutable artifacts with deliberate logical pointer updates.
- Existing outputs remain available after downstream failures; publication gates control visibility changes.
- Session schedules default to skipping overlap and missed occurrences, with visible records.
- Imports never enable triggers or execute code; native/remote transfer requires explicit runtime selection.
- JSON definition editing plus generated-code inspection; arbitrary reverse code synchronization deferred.

### 18.2 Questions to resolve during P0 without blocking this plan

1. Which model/task combinations will be certified for the first release beyond tabular TF.js training and eligible fine-tuning?
2. Which existing connection adapters can support a stable full extract, and which require new cursor/snapshot work?
3. Should a reusable named evaluation recipe be a new project asset type or a versioned pipeline configuration initially?
4. What exact desktop service/environment APIs can be reused after inspecting `DLWAY-IDE`?
5. What storage budgets and history defaults fit the target user devices, based on measurements?

The defaults above let implementation start. Resolve these choices into recorded decisions and acceptance scope before the corresponding adapter is advertised as supported.

## 19. Source map for implementation

These paths anchor the plan to the reviewed checkout. Comments in older files can lag behavior; verify the relevant call path when extracting a service.

| Area                                | Primary references                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Product intent and delivery context | [Description](DLWAY_Description.md), [backlog](docs/backlog.md), [sprint tracker](docs/sprint.md).                                                                                                                                                                                                                                   |
| Studio integration                  | [Studio page](app/studio/page.tsx), [dependency versions and scripts](package.json).                                                                                                                                                                                                                                                 |
| Projects, persistence, locking      | [Project store](lib/project-store.ts), [IDB schema](lib/idb/schema.ts), [tab lock](lib/tabLock.ts), [workspace bridge](lib/workspace-store.ts).                                                                                                                                                                                      |
| Dataset model and resolution        | [Dataset/version types](lib/dataHub/model/types.ts), [dataset store](lib/dataHub/store/datasetStore.ts), [current loader](lib/dataHub/transform/loadDatasetSource.ts), [database snapshot policy](lib/database/snapshotMode.ts).                                                                                                     |
| Recipe reuse                        | [Recipe store](lib/dataHub/transform/recipeStore.ts), [recipe execution/publication](lib/dataHub/transform/apply.ts), [multi-input SQL compiler](lib/dataHub/transform/compileMultiInputSql.ts).                                                                                                                                     |
| PrepFlow reuse and gaps             | [Panel save/materialize paths](components/studio/PrepFlowPanel/index.tsx), [graph runner](lib/ml/preprocessing/graph/graphRunner.ts), [legacy flattening](lib/ml/preprocessing/graph/flatten.ts), [serialization](lib/ml/preprocessing/serialization.ts), [split transform](lib/ml/preprocessing/transforms/mlprep/splitDataset.ts). |
| Builder and training                | [Builder graph persistence](components/studio/builder/BuilderCanvas.tsx), [model dataset sampling](components/studio/ModelBuilder.tsx), [editor runtime integration](components/studio/CodeEditor.tsx), [TF.js hook](hooks/use-tfjs.tsx), [TF.js worker](public/tfjs-worker.js).                                                     |
| Models and fine-tuning              | [Model artifact format](lib/ml/modelArtifact.ts), [disk model registry](lib/ml/modelRegistry.ts), [Fine-Tune](components/studio/FineTune.tsx), [eligibility](lib/ml/fineTuneEligibility.ts).                                                                                                                                         |
| Inference and deployment            | [Inference service](lib/ml/inferencePipeline.ts), [smoke validation](lib/ml/deploymentValidation.ts), [Deploy panel](components/studio/Deployment.tsx).                                                                                                                                                                              |
| Reporting                           | [Dashboard persistence](lib/dashboard-store.ts), [Dashboard execution/cache paths](components/studio/Dashboard.tsx).                                                                                                                                                                                                                 |
| Jobs and recovery                   | [Job contracts](lib/jobs/types.ts), [queue runner](lib/jobs/runner.ts), [persistence behavior](lib/jobs/persist.ts).                                                                                                                                                                                                                 |
| Packaging and resources             | [Dataset bundle format](lib/dataHub/bundle/format.ts), [engine contract](lib/dataHub/engine/types.ts), [bundle discipline](scripts/check-bundle-discipline.mjs).                                                                                                                                                                     |
| Copilot                             | [Workspace tool bridge](lib/copilot/workspace-bridge.ts), [tool registry](lib/copilot/tools/index.ts), [permissions](lib/copilot/permissions.ts).                                                                                                                                                                                    |

Implementation should also re-read the relevant installed guides under `node_modules/next/dist/docs/` before writing Next.js code, as required by `AGENTS.md`.
