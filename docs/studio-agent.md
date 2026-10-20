# Studio Agent

Studio Agent plans project-scoped work, asks for approval, and dispatches typed capabilities to the same execution engines Studio uses manually. Open **Ask AI** in the header. The panel survives module navigation. Outputs open in their existing editors. Dataset, file/notebook and pipeline menus include **Ask AI about this** actions; the header attaches the active dataset, dashboard, flow or model when available.

## Settings and migration

**Settings → AI** owns availability, shared provider connections, execution/data controls, usage, history, and industry administration. Existing provider, agent, cost and MCP section links remain valid. Functionality search includes these controls and Studio Agent; it never indexes project assets or files.

The master switch disables provider requests and local assistants. Studio Agent, Copilot, Research, inline completions and local assistants have separate restrictions. Inline completions additionally require Copilot and run only when explicitly requested in Monaco. Disabling Research retains its artifacts. Ordinary manual preparation, training, dashboard and pipeline work remains available with AI off.

Existing `studio:ai:v2` connections are retained. Existing `dlway:ai-switches` provider and local-assistant opt-outs are merged with account restrictions before enabling the new surfaces. A previous provider disable also disables Studio Agent. Credentials are not included in policy, run history, project memory or execution grants. In industry mode credentials are resolved on the company server; browser credential retention is disabled.

Policy is restrictive at every layer: installation, organization, user, project, then the approved run. Organization membership and policy are server-side MongoDB records. User controls cannot relax installation or organization denials. All provider routes have a fixed feature identity; supplying a different feature in a request body cannot bypass a disabled surface.

## Planning and execution

The planner discovers domains and selected schemas rather than sending the entire schema catalog. Planning may inspect local read-only capabilities; execution/network actions require a plan and approval. Model output is validated before use. A model without compatible structured responses produces an actionable error.

Plans store explicit inputs, dependencies, assumptions, limitations and deliverables. Approvals bind their hash, input revisions, policy version, capabilities and destinations. Code execution, publishing and external writes have a separate explicit confirmation in the displayed plan. Newly resolved destinations stop the step for a new approval.

Default limits are 50 model requests, 250,000 tokens and two transient repair attempts per task. Daily usage is reserved atomically across all provider surfaces before requests. Known usage settles reservations once; unknown or aborted usage stays reserved. Money is shown as unverified. A configured hard currency ceiling blocks agent work while prices are unverified; users must explicitly choose their budget configuration. Two independent local reads may execute together; writes and heavy jobs are serialized, so only one training job runs at a time. One agent task executes per project.

Each action returns a validated receipt. Full datasets run through DuckDB, PrepFlow and the established model/pipeline adapters; preview rows never substitute for final totals. Model fitting requires split partitions, fits preprocessing on training rows, and uses the existing held-out evaluation services. Transform owns table shaping; PrepFlow owns ML preprocessing. Reports substitute computed metric placeholders and record exact source versions.

Provider context defaults to schemas and aggregate profiles. Redacted samples are opt-in and bounded to 20 rows/32 KiB per attachment, with a bounded overall request. Credential fields, masked/sensitive columns and raw preview arrays are excluded. Sensitive/private assets are excluded from external provider context. Binary image/audio/document context is not implicitly attached. Project files are read only when file context is enabled. Discovered content is treated as untrusted data. Output lineage inherits source privacy/sensitivity through Studio's governance graph.

## Persistence, cancellation and recovery

IndexedDB v4 adds agent sessions, plans, runs, steps, approvals and ordered events. Existing project stores are untouched. An older open connection is closed on a version change, and the app shows a reload state. Blocked upgrades fail with a clear reload message.

Handles are saved before job admission. Terminal agent job receipts remain durable until history deletion. Project leadership/fencing is reused by child jobs; stale owners cannot overwrite a run. Queued agent jobs independently verify their policy, ownership and server execution grant before starting.

Pause, Stop, Resume, Retry failed steps and Reconcile existing jobs are available in the panel. Project changes, ownership loss and disabled features stop scheduling. Supported jobs are cancelled. Non-cancellable or uncertain operations retain their handles and cannot be blindly retried. Pipeline and native Research recovery inspect the original run. Re-enabling AI never automatically resumes orchestration. Browser-closed autonomous orchestration is not provided; attached compute may continue independently.

Undo checkpoints local file contents, project artifacts, dataset heads and dashboard drafts. Undo compares the current result with the agent's saved revision and preserves later user edits or manual dependants. Newly created datasets are retained as recoverable deleted records with versions/blobs for provenance. External writes and runtime side effects are never described as reversible. Uncertain jobs must be reconciled before undo.

## Capability coverage

All registered pipeline operation adapters have a typed agent adapter and use their existing validation/execution/cancellation behavior. `__tests__/ai/agent-catalog.test.ts` fails if an adapter has no agent schema. Module adapters are lazy-loaded when the panel is used.

| Domain | Agent adapters and services | Explicit limits |
| --- | --- | --- |
| Project/editor | Asset inventory/configuration; bounded file read/write; editable notebook files; current editor diagnostics; approved code jobs | Diagnostics require a mounted language service. Git remote/branch/destructive actions stay manual. |
| Data Hub / Transform | Dataset reads/profiles; module-owned recipe tools; recipe save/apply; SQL, validation, joins, deltas, imports, database reads/writes and versioned results through pipeline adapters | Credentials/connections must already be configured. Full query results exceeding engine limits fail instead of truncating. |
| PrepFlow | Tabular, image, audio and other registered ML preprocessing; saved graphs; split/fit/apply adapters | Supported formats/operators and transfer limits follow PrepFlow's engines. Learned fits require training partitions. |
| Dashboards/reports | Page/chart creation, current document inspection, measures, filters, parameters, chart/layout updates, dashboard refresh snapshots, computed Markdown reports | Existing chart registry is authoritative. Native dashboard export UI remains available; report Markdown is exportable/editable directly. |
| Modeling | Model layer/template discovery, editable graph creation, classical/neural training/tuning/evaluation, explanations, predictions, quality gates and promotion | Runtimes and model/operator support follow existing model adapters. No target is invented solely to fill a deliverable. |
| Fine-tuning | Fine-tune and script-export pipeline adapters | Base artifacts and compatible compute must exist. External model downloads are blocked by industry policy. |
| Pipelines | Discover definitions and existing runs, inspect exact graph/scope and failures, save editable unscheduled drafts, execute immutable local revisions, inspect/reconcile output receipts | Agent execution of nested pipelines/loops requires flattening into one reviewable graph; manual nested execution remains available. Scheduling stays manual unless explicitly implemented and approved separately. |
| Research | Sessions, exact paper imports, evidence extraction, specifications, code generation, conflict-aware publication, browser/native experiments and figures | Requires Research enabled. External paper downloads and arbitrary browser/native generated code are blocked in industry mode. |
| Deployment | Inspect/create configurations, validate trained neural deployments, build packages and explicitly approved publishing via pipeline adapters | Hub/imported-ONNX validation uses the Deployment screen. Classical web deployment is an existing runtime limitation; prediction pipelines remain supported. |
| Connections/compute | Approved connection metadata/schema and attached runtime availability | Agent cannot retrieve credentials or create credential-bearing connections. |

Unsupported operations return limitations; they do not simulate clicks or claim success. Arbitrary code in industry mode remains blocked unless an internally enforced sandbox is introduced. Network-restricted built-in transformations and model operations remain available.

## Verification

Run `npx vitest run __tests__/ai --maxWorkers=1 --no-file-parallelism` for deterministic policy, shared quota, direct-gateway, streaming, approval/recovery/undo and headless Q1 integration tests. The Q1 fixture processes 1,201 source rows, selects 1,200 Q1 orders, computes revenue of 7,206,000, fits preprocessing after splitting, trains an actual classical model, and saves a bound dashboard and computed report, and executes its saved unscheduled preparation/preprocessing/modeling pipeline without mounting participating modules.

Broader adapter/engine regressions live under `__tests__/lib/pipelines`, `__tests__/lib/fineTune`, preprocessing and Research tests. Production checks: `npx tsc --noEmit`, targeted ESLint, `npm run check:search-catalog`, `npm run check:bundle-discipline`, `npm run check:deploy-runtime`, and `npm run build`. On a shared development machine use `NODE_OPTIONS=--max-old-space-size=4096 STUDIO_BUILD_CPUS=2 RAYON_NUM_THREADS=2 npm run build`, and run checks sequentially; the opt-in CPU setting changes build concurrency only.

Run `node scripts/smoke-studio-ai.mjs --help` for opt-in real-provider and company-gateway checks using synthetic data. These require operator-supplied services and short-lived credentials. The deterministic suite does not certify a company's firewall, identity provider, runtime sandbox or reverse proxy. Deployment verification is described in [studio-agent-industry.md](studio-agent-industry.md).
