# About DLWΛY — Web Studio

**One line:** A zero-install, browser-based AI/ML, data-engineering, and BI workspace — Monaco editor, visual model builder, live database connectors, a drag-drop dashboard builder, and an agentic AI copilot, all running client-side.

**Status:** Live in production (Product 1 of the DLWΛY suite — shipped, not a prototype). Companion product: [DLWAY-IDE](../DLWAY-IDE/about.md) (the native Desktop IDE, Product 2).

---

## 1. What it actually is

DLWΛY Web Studio is a Next.js single-page "Studio" application that reimplements the core of an IDE + Jupyter/Colab + Tableau/Power BI + Kaggle/Hugging Face browser as one app, with almost all heavy computation pushed into the browser itself (WebAssembly, WebGL/WebGPU, Web Workers) rather than a backend. The backend that does exist is thin: auth, billing, live external database proxying, and an SSE relay for the AI copilot's model calls — not the ML/data workloads themselves.

## 2. Technology stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router), React 19, TypeScript 5 |
| Styling / UI kit | Tailwind CSS v4, shadcn/ui (Radix UI primitives), `lucide-react` |
| State | Zustand (auth), module-level pub/sub (`workspace-store.ts`, `project-store.ts`), React Context (theme), TanStack React Query |
| Code editor | `@monaco-editor/react` (the VS Code editor engine) |
| In-browser Python | Pyodide (CPython compiled to WebAssembly), run inside a dedicated Web Worker |
| In-browser ML training | TensorFlow.js, WebGL/WebGPU acceleration |
| Visual pipeline canvas | `@xyflow/react` (React Flow) |
| In-browser SQL/OLAP engine | `@duckdb/duckdb-wasm`, `apache-arrow`, `sql.js` |
| Charts / dashboard codegen | Recharts (analytics widgets) + hand-written D3.js code generation, rendered sandboxed in an `<iframe>` |
| Git | `isomorphic-git` + `@isomorphic-git/lightning-fs` (a real git client running entirely client-side) |
| Auth | Custom JWT (Web Crypto HMAC-SHA256, not `jsonwebtoken`/`jose`), httpOnly refresh cookie, MongoDB/Mongoose persistence, TOTP 2FA (`otplib`), GitHub/Google OAuth |
| Billing | Stripe (`stripe`), plan gating in `lib/plans.ts` / `lib/permissions.ts` |
| Live external databases | `pg`, `mysql2`, `mongodb`, `mssql`, `snowflake-sdk`, `@google-cloud/bigquery` |
| File format parsing | `papaparse`, `xlsx`, `pdfjs-dist`, `mammoth` (docx), `h5wasm` (HDF5), `hyparquet` (Parquet), `netcdfjs`, `geotiff`, `music-metadata`, `exifr` |
| AI copilot | `@anthropic-ai/sdk` (Claude), with an OpenAI-compatible fallback provider path |
| Local model inference | `@huggingface/transformers` (Transformers.js) |
| Testing | Vitest (`vitest.config.mts`), `fake-indexeddb`, `jsdom` |
| Deployment | Vercel (`vercel.json`, `.github/workflows` CI) |

Everything in the "in-browser" rows above is chosen specifically so a user's dataset and code never have to leave their machine unless they explicitly opt into a hub import or a live database connection.

## 3. Studio modules (what a user actually sees)

The Studio (`app/studio/page.tsx`) is a single-page shell with a VS Code–style icon sidebar. Every view is always mounted and toggled with `display: none` so state (open files, loaded datasets, in-progress dashboards) survives switching tabs.

### Code Editor
Multi-file Monaco workspace with a tree file explorer, split editing, an integrated terminal (ANSI output), a command palette (`⌘⇧P`), rebindable shortcuts, and three runtimes: Python (Pyodide/WASM), a sandboxed JS runtime, and TensorFlow.js. Live parameter-count/memory estimation runs alongside the editor for TF.js models.

### Visual Model Builder
Drag-and-drop neural network canvas (Dense, Conv2D, LSTM, GRU, Dropout, BatchNorm, Pooling, Embedding, …) with a properties panel per layer and live code generation. It emits real, runnable code across **four generator paths**: TensorFlow.js (`tfCodeGenerator.ts`), PyTorch (`codeGenerator.ts`), a "Classical ML" path for non-neural algorithms that runs as plain JS inside the same TF.js worker (`classicalCodeGenerator.ts`), and dedicated fine-tuning generators for an existing saved TF.js model (`tfFineTuneCodeGenerator.ts`) or a Hugging Face PyTorch/`transformers` model (`hfFineTuneCodeGenerator.ts`). Keras is not a real target — it shows up only in code comments comparing TF.js's API against Keras. Also included: a resource estimator (parameter count, memory footprint, estimated training time) and one-click templates (LeNet, VGG-style, ResNet-style, LSTM).

### Data Hub
Multi-source ingestion (CSV/JSON/TSV upload, URL import, folder batch loading, paste), a paginated/sortable/filterable table preview, a live multi-database connector layer, and a Web-Worker-backed parser so large files don't block the UI. A "source registry" tracks every loaded dataset and lets the user switch the *active* dataset, which then flows automatically into PrepFlow, the Dashboard, and the Code Editor.

**Live database connectors** (`lib/database/`): real, working adapters — not stubs — for **seven engines: PostgreSQL, MySQL, MongoDB, Redshift (via the Postgres wire protocol), Snowflake, BigQuery, and SQL Server**. Connection secrets are AES-256-GCM encrypted at rest (`lib/database/crypto.ts`, which also redacts secrets out of error messages before they reach a log or the client); row data is transported as Apache Arrow IPC for efficient columnar transfer (`lib/database/arrow.ts`); table metadata is cached to cut down repeat round-trips to slow warehouses.

### PrepFlow
A node-graph, no-code data-wrangling/EDA pipeline builder (Source → Step → Output nodes) backed by a genuinely large transform library: **90+ individual transforms** across cleaning (dedup, impute, outlier handling, winsorize, fuzzy clustering), encoding (one-hot, ordinal, target, WoE, hashing), scaling (min-max, z-score, PCA), class-imbalance handling (SMOTE and variants, over/undersampling), feature engineering, structural reshaping (pivot/melt, split/merge, explode), datetime and time-series (lag/lead, rolling windows), text (tokenize, stem, TF-IDF, sentence embeddings), imaging and audio preprocessing, dataset joins, and validation/drift-detection steps — each registered in a central `preprocessing/registry.ts`. Automated EDA covers missing values, distributions, correlations, and class balance. Transform pipelines execute with a dual strategy: compiled to SQL and run through DuckDB when possible, falling back to an in-browser step runner under a 2M-row ceiling. Recipes are persisted with content-hashed lineage back to the source dataset version (`recipeStore.ts`, added September 2026), so a cleaning pipeline can be saved, reused, and re-applied across datasets instead of rebuilt by hand each time.

### BI Dashboard
A Tableau/Power BI–style drag-drop dashboard builder: a Rows/Columns/Marks shelf, calculated fields and parameters, story points, and a growing chart-type registry (line, column, bar, donut, scatter, KPI, table, …), each rendered as sandboxed, dynamically generated D3.js.

### Dataset / Model Hub
**Kaggle**: credentialed dataset search and download straight into the Data Hub (`lib/kaggle/client.ts`). **Hugging Face**: model search/detail browsing plus a real fine-tuning path (`FineTune.tsx`) that emits a `torch>=2.2`-based training script. The September 2026 addition, `lib/huggingface/importJob.ts`, adds two distinct ingestion modes: **"import"** mode streams each Parquet split from the Hub directly into OPFS (never buffered fully in memory) and ingests it as a normal dataset; **"live"** mode copies zero bytes and instead creates a `RemoteParquetRef` asset that reads the Hub's files over HTTP on demand for profiling/schema/transform. Gated/private repos are supported via token auth. This is real working plumbing, not a placeholder link out to Kaggle/HF's own websites.

### AI Copilot
Not a chat widget bolted on — an in-browser coding **agent** modeled directly on Claude Code's own architecture, with two modes:
- **Chat mode**, proxied through a thin API route to any OpenAI-compatible endpoint.
- **Agent mode**, where the actual agent loop runs *in the browser* (`lib/copilot/agent-loop.ts`); the server route is a stateless SSE relay only, kept short-lived to fit serverless function limits. Supporting tool suite: filesystem, editor, git, python, notebook, search, task/todo, and web tools — plus subagent dispatch, MCP client support, custom agents/slash-commands, a tool-approval/permissions model, checkpoints/diffing for undo, and context compaction.

### Source Control
Git operations (status, diff, stage, commit, branches) implemented client-side over `isomorphic-git`, against an in-browser filesystem — a real git client with no server-side git process.

### Auth, Billing, Account
JWT auth with refresh rotation, GitHub/Google OAuth, TOTP 2FA, password reset via email, and Stripe-backed Free/Pro/Max plans that gate feature limits.

### Landing / marketing site
A scroll-driven, five-act marketing narrative (Ingest → Prepare → Architect → Train → Deploy) with a separate pricing page (`app/pricing/page.tsx`) driving Free/Pro/Max tiers from `lib/plans.ts`. A `NeuralNetworkScene` 3D hero (Three.js, deterministic seeded layout, idle rotation + pulse animation) exists as a built component but is not currently wired into the live landing page — a separate static prototype of the same concept lives under `design/3d-scroll-prototype/`. Note: "Team collaboration" is listed as a Max-tier pricing feature flag, but no real-time collaboration code exists anywhere in the app yet (see Section 5).

## 4. Architecture notes worth knowing

- **No `src/`** — everything lives at the project root in `app/`, `components/`, `hooks/`, `lib/`.
- **No `middleware.ts`** — Next.js 16 renamed this to `proxy.ts`; route protection is cookie-presence based at the proxy layer, with real token verification inside each API route.
- Each heavy runtime (Pyodide, TF.js, JS sandbox, CSV/JSON parsing, preprocessing) runs in its **own Web Worker**, so the main React thread stays responsive during training or large-file parsing.
- State is deliberately split three ways: Zustand for auth, a pub/sub module (`workspace-store.ts`) for the live editor session, and a separate durable project manifest (`project-store.ts`, mirrored to `.dlway/project.json` on disk-backed folders) for the asset registry (datasets, prep flows, models, dashboards). These are not interchangeable — a common source of confusion in the codebase.
- Testing infrastructure (Vitest) is wired up and CI-gated. Real (not placeholder) test suites now exist for the auth flow, the account store, and the project store (`__tests__/lib/`) — this contradicts the in-repo `CLAUDE.md`, which still claims "no test files exist yet" and should be corrected. Coverage is still thin relative to the size of the app; `tests/datasets/*.csv` remain manual-exercise fixtures, not automated tests.

## 5. Roadmap — committed, not yet built

These aren't speculative — they're features this FYP commits to shipping. Listed here in full (and mirrored in [`docs/backlog.md`](docs/backlog.md)) so this file gives the complete picture of where the whole DLWΛY suite is going, including the pieces that land on the Desktop side:

- **Research-paper/dataset upload → automatic baseline generation** (Web Studio, primary): upload a paper or dataset, and DLWΛY auto-trains a battery of baseline models (e.g. logistic regression, random forest, a small neural net) and generates comparison charts and result tables — cutting "found a dataset" to "have a baseline to beat" from a day of boilerplate to minutes.
- **Real-time multi-user collaboration** (Desktop-only): no CRDT/multiplayer code exists in either product today; this ships on Desktop specifically.
- **Distributed / multi-machine training** (Desktop-only): Desktop's training studio is single-machine only today; multi-GPU/multi-node training is next.
- **Python version and library/environment management** (Desktop-only, by design — the browser has no real filesystem or interpreter to manage): a real conda/venv/pyenv interpreter switcher and a pip/conda package-manager UI, replacing Desktop's current PATH-only detection.
- **A headless, terminal-based IDE** (Desktop): a no-GUI editing/terminal/LSP session for remote/SSH use, sharing the Desktop IDE's backend. See [`../DLWAY-IDE/about.md`](../DLWAY-IDE/about.md) §5 for the technical detail.
