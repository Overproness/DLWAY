<div align="center">

<br/>

<img src="app/icon.svg" alt="DLWAY logo" width="64" height="64" />

# DLWAY

**A local-first, zero-install AI/ML, data-engineering, and analytics workspace.**

[![Next.js](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?style=flat-square&logo=tailwindcss)](https://tailwindcss.com/)
[![TensorFlow.js](https://img.shields.io/badge/TF.js-4.22-FF6F00?style=flat-square&logo=tensorflow)](https://www.tensorflow.org/js)
[![Node](https://img.shields.io/badge/Node-%E2%89%A522.13-339933?style=flat-square&logo=nodedotjs)](https://nodejs.org/)

[**Open the Studio**](https://dlway.org/studio) · [Download the desktop app](https://dlway.org/download) · [Docs](https://dlway.org/docs) · [Tutorials](https://dlway.org/tutorials) · [Blog](https://dlway.org/blog)

[X](https://x.com/dlwayorg) · [LinkedIn](https://www.linkedin.com/company/145281867/)

</div>

---

## What is DLWAY?

DLWAY is a unified workspace that covers the whole data-to-deployment lifecycle — **ingest, clean, visualize, build, train, evaluate, deploy, and automate** — in one continuous, synchronized application that runs on hardware you already own.

Today a data practitioner's work is scattered: Jupyter or VS Code for code, a visual pipeline tool for no-code workflows, Power BI for dashboards, Kaggle and Hugging Face in browser tabs for data and models, and a paid cloud notebook underneath it all. Every hop means re-uploading or re-exporting data. DLWAY collapses that chain into one workspace with one project format, and no cloud dependency is required to get value from it.

The name is short for "Deep Learning, Your Way".

### The DLWAY suite

| Product | What it is | Status |
|---|---|---|
| **Web Studio** *(this repository)* | Zero-install, browser-based workspace. Python via Pyodide (WebAssembly), training via TensorFlow.js (WebGL/WebGPU), SQL via DuckDB-WASM, project state in the browser (OPFS / IndexedDB). | Live |
| **Desktop IDE** *(separate `DLWAY-IDE` repository)* | Native Tauri (Rust) application: a code editor with an AI agent, the Studio's modules running natively, real Python environments, PyTorch on the local CUDA GPU and full filesystem access. | Released for Windows, macOS and Linux ([download](https://dlway.org/download)) |

Install the desktop app with one command: `curl -fsSL https://dlway.org/install.sh | sh` on macOS and Linux, or `irm https://dlway.org/install.ps1 | iex` in PowerShell on Windows. The scripts (in [`public/`](public)) pick the right package for the system: the `.dmg` for Apple silicon or Intel, the `.deb`, `.rpm` or pacman package through the system's package manager, or the AppImage.

Both share a single UI language and a project format: a design the browser can export (**Scale to GPU** in the Model Builder) is written as a plain folder or zip, trained by the Desktop on the computer's own CUDA GPU, and read back by the Web Studio, with no conversion step. Designs that use layers outside the portable format (recurrent, attention, Hugging Face blocks) stay browser-only and say why. This has been run end to end on one laptop (an RTX 3050) at the command and code level; the Desktop window itself is new and has had less use. See [docs/project-format.md](docs/project-format.md).

### Why local-first?

- **Private by default** — datasets, code, and models stay on your machine. Data leaves only when you explicitly opt in (a Kaggle/Hugging Face import, a live database connection, an attached Jupyter server, or an AI Copilot request).
- **No install, no admin rights** — open a URL and start working; ideal for locked-down corporate, school, or lab machines.
- **No metered compute** — training, transforms, and queries run on your own CPU/GPU. No cloud GPU bill, no notebook session that times out mid-run.
- **Air-gap friendly** — Python and its packages can be cached for offline use.

---

## Studio Modules

The Studio (`/studio`) is a single-page shell with a VS Code–style icon sidebar. Every view stays mounted, so open files, loaded datasets, and in-progress dashboards survive switching between modules.

### Code Editor
Multi-file [Monaco](https://microsoft.github.io/monaco-editor/) workspace (the VS Code editor engine) with a tree explorer, split editing, an integrated ANSI terminal, a command palette (`⌘⇧P`), rebindable shortcuts, and live parameter-count / memory estimates for TF.js models. Three runtimes:

- **Python** — Pyodide (CPython on WebAssembly) in a dedicated Web Worker, or an attached Jupyter server for heavier compute (see [Remote compute](docs/remote-compute.md)). Python and its packages can be cached for **offline use** from *Code › Libraries*.
- **JavaScript** — an isolated sandbox worker.
- **TensorFlow.js** — WebGL/WebGPU-accelerated training.

A project can be kept in a **folder on your computer** (File System Access API). The Explorer follows that folder: files another program adds, changes or deletes show up within seconds (on focus, while the Explorer is in view, and at once where the browser has `FileSystemObserver`), without ever replacing unsaved work. Files and whole folders can be **dropped** onto the Explorer (onto a folder to go into it), **pasted**, or picked with **Add files**; they are written into the folder as they are, or, for a project kept in the browser, its text files are kept with the project. A name already taken gets a number instead of being overwritten.

### Data Hub
The entry point for data.

- **Ingestion** — upload CSV/JSON/TSV, Excel, Parquet, HDF5, NetCDF, GeoTIFF, PDF, DOCX and more; import from a URL; paste raw data; or load a whole folder with automatic format detection. Parsing runs in Web Workers so the UI stays responsive.
- **Source registry** — every loaded dataset is tracked; switch the *active* dataset and it flows into PrepFlow, the Dashboard, and the Code Editor.
- **Preview first** — importing data opens its preview. Full profiling is optional via *Profile dataset*; small CSV/TSV/PSV tables use a bounded JavaScript path, and saved statistics, quality checks, correlations and previews are reused per dataset version. The Iris sample is bundled locally.
- **Live databases** — real adapters for **PostgreSQL, MySQL, MongoDB, Redshift, Snowflake, BigQuery, and SQL Server**. Connection secrets are AES-256-GCM encrypted at rest and redacted from errors; rows travel as Apache Arrow.
- **Kaggle** — credentialed dataset search, preview, and download straight into the project.
- **Hugging Face** — model and dataset browsing. Parquet splits can be **imported** (streamed into OPFS, never fully buffered in memory) or attached **live** as a remote reference that reads over HTTP on demand. Gated/private repos are supported via token.
- **Lineage & versioning** — datasets carry versions, diffs, and lineage back to their sources.
- **Samples and live capture** — **Add data → Sample datasets** remains available after your first import. **Add data → Live stream / device** records a sensor over USB serial (or a simulated board, or a WebSocket) with a live plot and labels, and saves each recording as a session in a dataset; the Signal Lab and Image Lab and the signal and image steps work on it. The older raw capture reads WebSocket (WSS), Serial / COM and compatible WebUSB devices as text lines. See [stream capture](docs/stream-capture.md) for formats, device settings and limits.

### PrepFlow (visual data preparation & EDA)
A node-graph, no-code data-wrangling builder (Source → Step → Output) backed by a large transform library — cleaning, encoding, scaling, class-imbalance handling, feature engineering, reshaping, datetime/time-series, text, imaging and audio preprocessing, joins, and validation/drift checks. Automated EDA covers missing values, distributions, correlations, and class balance. Pipelines compile to SQL and run through DuckDB when possible, falling back to an in-browser step runner. Saved **recipes** keep content-hashed lineage to the source dataset version, so a cleaning pipeline can be reused across datasets. A step's settings show its input's columns, statistics and a preview straight away, even when that input is another step that has not run yet (the steps before it run on demand). **Your steps** lets a project add its own steps, written in Python or JavaScript.

### Model Builder
A drag-and-drop neural network canvas (Dense, Conv2D, LSTM, GRU, Dropout, BatchNorm, Pooling, Embedding, …) built on React Flow, with a per-layer properties panel and live code generation. Every connection carries its tensor shape; one that cannot work turns red with a plain-language reason and a one-click fix, and each rule is tested against TensorFlow.js itself (`components/studio/builder/shapes/`). Code generators:

| Generator | Output |
|---|---|
| TensorFlow.js | Browser training in the TF.js worker |
| PyTorch | Python for Pyodide or an attached kernel |
| Classical ML | Non-neural algorithms run as plain JS in the TF.js worker |
| Fine-tuning | Saved TF.js models and Hugging Face PyTorch/`transformers` models |

Includes a resource estimator (parameters, memory, training time) and one-click LeNet, VGG-style, ResNet-style, and LSTM templates.

A project can hold **several model designs**, switched from the header; a run trains on **any version of the chosen dataset** and records which; every run is kept in a **Runs** tab (curves, dataset version, the design it used, the model it made); and while one run is going, further runs can be **queued** to follow it.

### Train, Evaluate & Fine-Tune
Live loss/accuracy curves and hardware utilization during training, plus evaluation, confusion matrices, prediction-error views, and quality gates. The **Errors** tab in the Model Builder shows where an evaluated model goes wrong, from the predictions every evaluation keeps for each row: the mistakes it makes most (with a 95% interval on every rate), the rows it is most sure about and wrong, how far its confidence can be trusted, and **failure slices**, groups of rows (for example `region = north and age < 25`) where it errs more than elsewhere, each kept only if it passes a test corrected for how many groups could have been looked at. Any set of rows can be saved as a dataset, with the model's answer beside each row. The **Fine-Tune** module builds a runnable training script from a saved model or a Hugging Face checkpoint.

### Pipelines (automated data engineering)
Repeatable ETL/ELT and ML jobs built on a graph editor, with adapters for reading datasets and models, fitting and applying preprocessing, training classical and neural models, evaluating, batch prediction, quality gates, running code, refreshing Kaggle/database/dashboard sources, branching and merging, and building deployment packages. Runs can be started manually, on a **schedule** (cron), or by an **event trigger** — no separate orchestrator such as Airflow needed.

**Capture WebSocket** collects a bounded stream window and publishes a dataset version for downstream steps. Hardware captures saved in Data Hub can be reused through **Read Dataset** with the latest-ready version policy.

### BI Dashboard
A Tableau/Power BI–style drag-and-drop builder with a Rows/Columns/Marks shelf, calculated fields, parameters, and story points. Charts are dynamically generated, sandboxed D3.js from a growing chart registry (line, column, bar, donut, scatter, KPI, table, …). Doubles as a live view of training metrics and a resource monitor.

### Research
Multi-PDF/arXiv sources, source-linked review, editable configuration and concrete PyTorch, TensorFlow.js or logistic-regression projects. Real training/evaluation produces automatic editable Dashboard figures with frozen run provenance. See the [Research guide](docs/research.md) for supported models, licensed tutorial fixtures, execution, recovery and validation limits.

### Deployment
Turn a trained model into a web page that runs it on the visitor's own device, with a form built from what the model takes and gives. Shape the page next to a live preview (a sandboxed frame running the bundle itself), check it (it loads, every output has the right form, sample inputs reproduce the Studio's answers, nothing looks like personal data), then download it as a web app, a single HTML file, a widget, a JavaScript module or model files, or publish it from the browser: to a Hugging Face static Space (signing in with Hugging Face in a popup, or a pasted token), to a Hugging Face model repository, to GitHub Pages, or to the project folder. Releases are kept, so an earlier one can be sent again, and a newer model of the same design is offered. Python apps (Streamlit, Gradio, a REST API, a notebook) run the same model on ONNX Runtime, with no TensorFlow to install, once its ONNX export has been shown to give TensorFlow.js's numbers in a sandboxed frame (and on Keras where a layer cannot be exported); the page can run on ONNX Runtime Web too, and a model's weights can be stored as 16-bit floats or 8-bit integers with the size saved and the change shown first. A model made elsewhere can be brought in as an ONNX file, a TensorFlow.js model or a Teachable Machine download. A model trained behind a preprocessing pipeline can ask visitors for the values in their data, and is scored on rows it did not learn from to see that the page prepares them as training did. A pipeline's Build package step makes packages that are listed beside the deployments. DLWAY hosts nothing: a site lives in your own account until you take it down. A model from the Hugging Face Hub is deployed the same way, with the page its task needs: labels for zero-shot, a question and a passage, a microphone for speech, boxes for detection, a conversation for chat; it runs in a web worker with transformers.js, on WebGPU or WebAssembly, and its files can be copied into the page; every task can also be handed on as a Streamlit app, a Gradio app or a REST API that runs it with transformers and PyTorch. A pipeline's **Publish Deployment** step sends a deployment's newest build to where it is live after a quality gate approves (a template wires it up), so a scheduled retrain can keep a published page current; the command palette opens the Deployment sections, and the AI Copilot can list, check and (when asked) publish a deployment.

### AI Copilot
A coding **agent**, not a bolted-on chat box. Chat mode proxies to an OpenAI-compatible endpoint; agent mode runs the loop *in the browser* while the server route is a stateless SSE relay. Tools cover filesystem, editor, git, Python, notebooks, search, todos, and web; it also supports subagents, MCP clients, custom agents and slash commands, a tool-approval model, checkpoints/diffs for undo, and context compaction.

Under **Settings → AI → Provider and model**, **Custom OpenAI-compatible** connects Ollama, LM Studio, vLLM and other compatible model servers. For local Ollama use `http://localhost:11434/v1`, a pulled model ID, and `ollama` as the key. Requests originate from the DLWAY backend, so `localhost` is that backend's machine. Production private-network access requires the operator's `AI_PROVIDER_ALLOW_PRIVATE_HOST=true` setting; company deployments additionally enforce approved HTTPS origins, models and server-managed credentials.

Personal accounts do not see Industry policy in settings, search or direct settings links. Company accounts use server-managed organization membership, and company installations can enforce their own installation policy. Members can connect approved gateways; owners and admins manage organization policy and membership. See [Industry Studio deployments](docs/studio-agent-industry.md) for provisioning and internal-only operation. The generated `/llms.txt` and `/llms-full.txt` include these setup and access details from the public documentation.

### Source Control
A real git client that runs entirely client-side (`isomorphic-git` on an in-browser filesystem): status, diff, stage, commit, and branches — no server-side git process.

### Projects, Accounts & Billing
Durable projects with a tab lock so one project isn't edited from two tabs at once. JWT auth with refresh rotation, GitHub/Google sign-in, TOTP two-factor, and password reset by email. Stripe checkout and plan-limit code ([`lib/plans.ts`](lib/plans.ts)) exists but is not wired to anything user-facing right now.

> The Extensions marketplace exists in the codebase but is currently disabled in the sidebar.

---

## Documentation and tutorials

Every module has a reference page under [`/docs`](/docs) and at least one step-by-step guide under [`/tutorials`](/tutorials). Both are written as plain content modules that the site renders, so they are versioned with the code:

| Module | Docs | Tutorials |
|---|---|---|
| Getting started | `introduction`, `quick-start`, `studio-tour`, `projects`, `jobs-and-notifications`, `keyboard-shortcuts` | Train a Classifier in Your Browser |
| Code Editor, Source Control, Remote compute | `code-editor`, `source-control`, `remote-compute` | Run Python and Training on a Remote Kernel |
| Data Hub | `data-hub`, `importing-data`, `database-connections`, `kaggle-and-huggingface`, `profile-versions-lineage`, `transform-window`, `folders-and-structure`, `data-model` | Explore and Profile a Dataset; Clean a Dataset with the Transform Window; Import Datasets from Kaggle and Hugging Face; Connect a Database and Control Writes; Organise an Image and Annotation Folder; Model Relationships Between Datasets |
| PrepFlow | `prepflow`, `prepflow-transforms` | Prepare Training Data with PrepFlow |
| Model Builder | `model-builder`, `how-the-canvas-checks-shapes`, `portable-projects` | From Template to Trained Model in the Model Builder; Train a Model on Your GPU with Scale to GPU |
| Pipelines | `pipelines`, `pipeline-steps`, `pipeline-runs-and-schedules` | Build Your First Pipeline; Schedule an Incremental Data Refresh |
| Dashboard | `dashboard`, `dashboard-charts`, `dashboard-calculations` | Build an Interactive Dashboard |
| Train, Fine-Tune, Deploy | `training-metrics`, `fine-tuning`, `deployment`, `deployment-packages` | Fine-Tune a Model You Trained; Deploy and Publish a Model |
| AI Copilot, Research | `ai-copilot`, `copilot-agent`, `research`, `research-guide` | Work with the AI Copilot Agent; Turn a Paper into a Running Experiment |
| Account and support | `privacy-and-storage`, `settings-and-account`, `troubleshooting` | |

To add or change a page, edit [`lib/content/docs.ts`](lib/content/docs.ts) and [`lib/content/docPages.ts`](lib/content/docPages.ts) (docs) or [`lib/content/tutorials.ts`](lib/content/tutorials.ts) and [`lib/content/tutorialPages.ts`](lib/content/tutorialPages.ts) (tutorials). A page's `content` uses the small Markdown subset rendered by [`components/marketing/content/Prose.tsx`](components/marketing/content/Prose.tsx): `##` and `###` headings, flat `-` and `1.` lists, fenced code, and paragraphs on a single line with `**bold**`, `` `code` `` and `[links](/path)`. It has no tables, nested lists, blockquotes or italics.

---

## Architecture

```
app/                    Next.js App Router
  studio/               The Studio shell (single page, all views)
  api/                  auth, stripe, copilot relay, kaggle, huggingface,
                        database proxy, jupyter, contact, waitlist
  (pricing, docs, blog, tutorials, about, contact, login, signup, …)
components/
  studio/               One folder per module (PrepFlowPanel, pipelines, datahub,
                        builder, dashboard, finetune, deployment, copilot, …)
  marketing/            Landing page + 3D "Forward Pass" scene (Three.js)
  ui/                   shadcn/ui primitives (Radix)
lib/
  dataHub/  pipelines/  ml/  copilot/  database/  jobs/  kaggle/  huggingface/
  runtime/  idb/  …     Domain logic, framework-free where possible
hooks/                  Runtime hooks (Pyodide, TF.js, JS sandbox, workers)
public/                 Web Workers, DuckDB assets, offline Python service worker
__tests__/              Vitest suites
docs/                   backlog, sprint notes, remote-compute architecture
design/                 Design references (DataHub, Model Builder, 3D prototype)
proxy.ts                Route protection (Next.js 16's replacement for middleware)
```

### Runtime model

Each heavy runtime lives in its **own Web Worker** so the React thread stays responsive:

```
Main thread (React UI)
  ├─ Python router ── attached Jupyter kernel (REST + WebSocket, when configured)
  │                └─ pyodide-worker.js (local default)
  ├─ tfjs-worker.js ── TensorFlow.js training, epoch metrics streamed back
  ├─ js-sandbox-worker.js ── untrusted JS in an isolated scope
  ├─ data / preprocessing workers ── parsing and transforms for large datasets
  └─ DuckDB-WASM ── SQL over local datasets
```

State is deliberately split three ways: **Zustand** for auth, a pub/sub module (`lib/workspace-store.ts`) for the live editor session, and a durable project manifest (`lib/project-store.ts`, mirrored to `.dlway/project.json` on disk-backed folders) for the asset registry. They are not interchangeable.

The server side is thin: auth, billing, live-database proxying, and an SSE relay for Copilot model calls. ML and data workloads are not run on it.

### Technology stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router), React 19, TypeScript 5 |
| Styling / UI | Tailwind CSS v4, shadcn/ui (Radix), Lucide, Framer Motion |
| Editor | `@monaco-editor/react` |
| Visual canvases | `@xyflow/react` (React Flow) |
| Python | Pyodide (WASM) or attached Jupyter |
| ML | TensorFlow.js, `@huggingface/transformers` |
| SQL / OLAP | DuckDB-WASM, Apache Arrow, sql.js |
| Charts | Recharts, generated D3.js |
| 3D | Three.js |
| Git | `isomorphic-git` + `lightning-fs` |
| Formats | `papaparse`, `xlsx`, `hyparquet`, `h5wasm`, `netcdfjs`, `geotiff`, `pdfjs-dist`, `mammoth`, `avsc`, … |
| Databases | `pg`, `mysql2`, `mongodb`, `mssql`, `snowflake-sdk`, `@google-cloud/bigquery` |
| Backend services | MongoDB (Mongoose), Firebase, Stripe, Nodemailer, `otplib` |
| AI | `@anthropic-ai/sdk` with an OpenAI-compatible provider path |
| State | Zustand, TanStack Query |
| Testing | Vitest, Testing Library, `fake-indexeddb`, jsdom |
| Deployment | Vercel |

---

## Getting Started

### Prerequisites

- **Node.js ≥ 22.13** (enforced by `engines` in `package.json`)
- npm

### Install & run

```bash
git clone https://github.com/Overproness/DLWAY.git
cd DLWAY
npm install
npm run dev
```

The app is served at **http://localhost:3000**; the Studio is at `/studio`. Python and TensorFlow.js runtimes initialise lazily the first time they're used.

> This project uses a version of Next.js with breaking changes from older releases. Before changing framework-level code, read the guides in `node_modules/next/dist/docs/` (see [AGENTS.md](AGENTS.md)).

### Environment variables

Create `.env.local` in the project root. The Studio's local features work without most of these; server features (auth, billing, database connectors, contact form) need the relevant group.

| Group | Variables |
|---|---|
| App | `NEXT_PUBLIC_APP_URL` |
| Auth & storage | `MONGODB_URI`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `DATASET_TOKEN_SECRET` |
| Encryption keys | `DB_CONNECTION_ENCRYPTION_KEY` (saved database connections), `EXTERNAL_CREDENTIAL_ENCRYPTION_KEY` (saved Kaggle and Hugging Face keys), `APP_ENCRYPTION_KEY` (two-factor secrets) |
| OAuth (GitHub) | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` |
| Firebase | `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` |
| Email | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `CONTACT_INBOX`, `FEEDBACK_INBOX` (bug reports and suggestions, defaults to `support@dlway.org`) |
| Usage analytics and the admin panel (optional) | `ANALYTICS_ENABLED` (`true` to collect; off by default), `ANALYTICS_SECRET` (optional, 16 or more characters; the keys that make visitors and accounts anonymous are made from `JWT_SECRET` when it is not set), `ANALYTICS_TIME_ZONE` (a time zone name such as `Asia/Karachi`; days in the reports are cut here, default `UTC`), `ANALYTICS_MONGODB_URI` (optional; a separate database for analytics, `MONGODB_URI` is used when it is not set), `DLWAY_ADMIN_ACCOUNTS` (who may open `/admin`), `ANALYTICS_EXCLUDED_ACCOUNTS` (accounts to leave out, see below) |
| Billing | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRO_PRICE_ID`, `STRIPE_MAX_PRICE_ID` |
| Database connectors | `DB_CONNECT_ALLOW_PRIVATE_HOSTS` (opt in to private-network hosts) |
| Sign in with Hugging Face (optional) | `NEXT_PUBLIC_HF_OAUTH_CLIENT_ID` (the client id of an OAuth app registered once on huggingface.co with no secret, for Deployment's publishing and the Data Hub's sign-in; see `.env.example` for how to register it. Without it a pasted token is the way in on localhost; on a public https address the site's own `/.well-known/oauth-cimd` document is used instead) |

Never commit `.env.local`.

#### Encryption keys

Saved database connections, saved Kaggle and Hugging Face keys, and two-factor secrets are encrypted on the server before they are stored, each with its own key. Without the key, saving fails with "Missing env var: DB_CONNECTION_ENCRYPTION_KEY" (or one of the other two). Make a key for each with:

```bash
openssl rand -hex 32
# or, without openssl:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Put each result in `.env.local` (and in your host's environment settings in production), then restart the server. Use a different key for each variable. Keep a copy somewhere safe: if a key is lost or changed, what was saved with it can no longer be read, and people have to enter those connections or keys again.

#### Usage analytics

DLWAY can record which pages and Studio modules are used, how long, where visitors came from, which buttons are clicked, where clicks repeat in frustration, which errors appear and a few things people get done (a project made, a dataset added, a model trained, a pipeline run). The browser sends these to `/api/analytics` on this site, and the server stores only the events and details listed in `lib/analytics/events.ts` in your own MongoDB (the `dlway_analytics` database), under keyed hashes: no IP address, user-agent text, raw browser id or raw account id is kept, and records expire on their own (90 days to 13 months; the daily active-account counts after about two years). File contents, file names, code, prompts and keys are never part of an event. Turn it on by setting `ANALYTICS_ENABLED=true` and restarting; with it off, nothing is collected and `/admin` shows a notice.

The numbers are read at `/admin`: Overview, Traffic (including where visits came from: AI assistants, social networks, search engines and tagged links), Signups, **People** (every account, with search and filters by sign-in method, plan, two-factor, signup dates and the team, and a CSV download), Usage, Errors, Downloads and AI. Social posts can use short links, `dlway.org/go/<source>/<campaign>/<post>`, which send the visitor on with campaign tags and count the click. Only accounts named in `DLWAY_ADMIN_ACCOUNTS` can open it; everyone else gets a plain 404. Signups and active accounts are counted by the server from the accounts themselves, apart from the usage events, so they cannot be inflated by made-up events. Accounts whose browser sends Do Not Track or Global Privacy Control are left out of the daily active-account count, as they are of the usage events.

To name the people who may open the admin panel, set `DLWAY_ADMIN_ACCOUNTS` to their email addresses or `uid:` account ids. Name accounts one by one: whole domains are ignored here, and each address should already have an account, because signing up does not check who owns an address. Admins are also left out of every number. To leave out your own testing accounts, set `ANALYTICS_EXCLUDED_ACCOUNTS` to a comma separated list of emails (`you@example.com`), whole domains (`*@yourcompany.com`) or account ids (`uid:abc123`). The check runs on the server each time someone signs in. A browser can also be switched off before anyone signs in by opening any page with `?analytics=off` on the end, or in Settings under Privacy. Visitors who send Do Not Track or Global Privacy Control are left out unless they turn it on themselves.

### Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start the dev server |
| `npm run build` | Production build. Runs the checks first (`prebuild`): search catalog, bundle discipline, network hosts, third-party notices, deploy runtime, OOM guard and image explain. Run it before every push: Vercel's deploy fails on the same checks |
| `npm start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm test` | Run the Vitest suite once |
| `npm run test:watch` | Vitest in watch mode |
| `npm run test:coverage` | Vitest with coverage |
| `npm run check:bundle-discipline` | Verify heavy libraries stay out of the main bundle |
| `npm run check:network-hosts` | Every host named in the code must be in `lib/privacy/networkInventory.json` (a link goes under `references`) |

---

## Routes

| Route | Description |
|---|---|
| `/` | Landing page (scroll-driven 3D narrative) |
| `/studio` | The Studio |
| `/download` | The desktop app for Windows, macOS and Linux, with the one-line install commands |
| `/install.sh`, `/install.ps1` | The install scripts (macOS and Linux; Windows PowerShell) |
| `/api/downloads/<id>` | Counts a download and sends it on to the GitHub release asset |
| `/go/<source>/…` | Short links for social posts, with campaign tags |
| `/admin` | Analytics and accounts, for the accounts in `DLWAY_ADMIN_ACCOUNTS` only |
<!-- | `/pricing` | Switched off for now | -->
| `/docs`, `/tutorials`, `/blog` | Documentation, guides, release notes |
| `/about`, `/contact`, `/privacy`, `/feedback` | Company pages, and the bug report and suggestion form |
| `/login`, `/signup`, `/forgot-password`, `/reset-password` | Authentication |

---

## Testing

Tests live in [`__tests__/`](__tests__) and run with Vitest (`vitest.config.mts`), covering auth, the project store, the Data Hub, preprocessing, jobs, the Copilot, Hugging Face, IndexedDB, and bundle discipline. Manual-exercise fixtures live in [`tests/datasets/`](tests/datasets).

```bash
npm test
```

---

## Deployment

Deployed on Vercel; see [`vercel.json`](vercel.json) and the workflow in [`.github/`](.github). Security headers are set in [`next.config.ts`](next.config.ts).

---

## Roadmap

Committed work is tracked in [`docs/backlog.md`](docs/backlog.md).

- [ ] **Research-paper / dataset upload → automatic baseline generation** — auto-train a battery of baselines and produce comparison charts and result tables
- [ ] **Real-time multi-user collaboration** *(Desktop)*
- [ ] **Distributed / multi-machine training** *(Desktop)*
- [ ] **Python version & environment management** — conda/venv/pyenv switcher and package-manager UI *(Desktop)*
- [ ] **Headless, terminal-based IDE** for SSH and unattended machines *(Desktop)*

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Contributions are accepted under the [Contributor License Agreement](CLA.md).

---

## License

DLWAY is source-available under a fair-code model (see [docs/licensing.md](docs/licensing.md)):

- **Non-commercial use is free** under the [DLWAY Community License](LICENSE.md): use, copy, change and share it. Forks you share must keep their source public under the same licence.
- **Commercial use needs a commercial licence** from DLWAY: write to info@dlway.org.
- **Enterprise features** in `ee/` folders and `*.ee.*` files are under the [DLWAY Enterprise License](ee/LICENSE.md).
- Third-party code keeps its own licence ([THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).

---

<div align="center">

Deep learning, your way.

**[Open the Studio →](https://dlway.org/studio)** · **[Download the desktop app →](https://dlway.org/download)**

</div>
