# DLWΛY Competitive Landscape & Module Roadmap (FYP Research Report)

*Prepared October 11, 2026 · For the DLWΛY (DLWAY) FYP team (2 people, ~6 months)*

DLWΛY cannot win by being "the end-to-end platform". Dataiku, Databricks, Snowflake, KNIME and Altair AI Studio already cover ingest-to-deploy, and Databricks and Dataiku both have free tiers. What DLWΛY can own is a narrow set of things no competitor we checked does natively:

1. One project file that runs zero-install in the browser and then natively on the user's own CUDA GPU.
2. A neural-network canvas that is bidirectionally synced with PyTorch code and hardware-aware: live shape inference, a "will it fit?" pre-flight and automatic OOM recovery.
3. A reproducibility and research layer (capsule with verify, leakage scanner, paper-to-baseline scaffold) aimed at students and researchers.

Build a narrow working core plus 5–6 of these differentiators, and cut the rest.

## TL;DR

- **Competitors.** Direct competitors fall into three groups: enterprise platforms (Dataiku, Databricks, Snowflake, SageMaker, Vertex AI, Azure ML), free desktop visual workbenches (KNIME, Orange, Altair AI Studio, Weka) and cloud notebooks (Colab, Kaggle, Hex, Deepnote, marimo/molab). Browser-WASM tools (JupyterLite, marimo WASM, Quadratic, Teachable Machine) and visual DL builders (PerceptiLabs, MATLAB Deep Network Designer) are prior art. In what we checked, none combines client-side browser compute with a native local-CUDA desktop under one project format. None has a hardware-aware, bidirectionally synced deep-learning canvas.
- **Top picks.** Live shape inference, the "Will it fit?" VRAM pre-flight, automatic OOM recovery, a reproducibility capsule with a "Verify" button, a leakage/data-health scanner and a scoped Paper → Baseline scaffold. Add an offline canvas-aware copilot and static web-app model export as standout demos. A local experiment tracker, .py/.ipynb + ONNX export and basic explainability are table stakes: build them cheaply, not as headline features.
- **Cuts and risks.** Cut or defer the autonomous AI scientist, active learning, the multimodal builder, framework translation, federated learning/differential privacy, real-time collaboration and full BI/ETL parity. The biggest verified technical risks:
  - Pyodide still has no wasm64 build\[1\] and no PyTorch.
  - @tensorflow/tfjs 4.22.0, published 21 Oct 2024, is still the latest release (per the tfjs GitHub Releases page and Snyk Advisor), and Google moved TensorFlow to a maintenance-focused commitment with TF 2.21 (March 2026).\[2\]
  - WebGPU on Linux is still patchy.\[3\]
  - DuckDB-WASM is single-threaded by default with a 4 GB ceiling.

---

## 1. Key Findings

1. **Do not claim "no tool covers the whole lifecycle."**
   - Dataiku DSS 14.x (latest 14.7.4, Sept 10, 2026) ships visual Flow, AutoML, and Code Studios with Claude Code (added in 14.5, April 2026).\[4\] It also added TFT/NHITS/TabICL algorithms (14.4), agents, Agent Hub, semantic models and, per its "What's new" page, native MCP capabilities.\[5\]\[6\]
   - Databricks Free Edition is perpetually free for non-commercial use, but serverless-only and quota-limited.\[7\]\[8\]
   - KNIME Analytics Platform (5.8.x) is free, open-source and desktop-native, and has included the K-AI assistant for all users since 5.4.\[9\]\[10\]
2. **The claims a committee cannot easily disprove are architectural ones, not feature counts.** Specifically: client-side browser compute *plus* native desktop CUDA under one project file; a DL layer canvas synced to PyTorch code that reasons about shapes and VRAM; and zero-server, zero-account operation.
3. **Many "novel" ideas from the earlier lists already exist as libraries.**
   - Lightning has a batch-size finder and an LR finder.
   - Cleanlab finds label errors, outliers and near-duplicates; Deepchecks has explicit train-test leakage checks.\[11\]\[12\]
   - FiftyOne's open-source Brain does embedding visualization.\[13\]\[14\]
   - Code Ocean sells "compute capsules"; CodeCarbon measures energy.\[15\]\[16\]
   - Paper2Code/PaperCoder (KAIST, arXiv 2504.17192) generates code repositories from ML papers.

   DLWΛY's differentiator is therefore *native, visual, local, integrated with the canvas*, not "first ever".
4. **The Web Studio training story needs a rethink.** TensorFlow.js has had no release since @tensorflow/tfjs 4.22.0 on 21 Oct 2024, which is still marked "Latest" on the tfjs GitHub Releases page. TensorFlow core moved to security, bug-fix and dependency updates with TF 2.21 (Google Developers Blog, March 6, 2026).\[2\]\[17\] Treat browser training as "small models for teaching and prototyping". Use ONNX Runtime Web (WebGPU inference) as the browser inference and export target, and put real training on Desktop.
5. **Pyodide is healthier but still constrained.**
   - Pyodide 314.0 (June 2026) ships Python 3.14.2, and PEP 783 was accepted, so Pyodide wheels can be published to PyPI.\[18\]\[19\]\[20\]
   - Still, "Pyodide has no wasm64 build", and threading/multiprocessing are not functional in standard Pyodide.\[1\]\[21\] marimo has added threading/multiprocessing adapters for its WASM notebooks.
6. **Scope reality.** Eleven modules plus paper-to-project is several person-years of work. Ship one vertical slice (tabular + image classification with PyTorch) and make 5–6 differentiators demo-perfect.

---

## 2. Competitor Landscape

**Legend:** **D** = direct · **A** = adjacent · **PA** = prior art · **(nv)** = from prior knowledge, not re-verified in this pass; check it before putting it on slides.

### 2.1 Enterprise end-to-end platforms

**Dataiku DSS (D)**
- **What it is.** Visual Flow, code recipes, AutoML, dashboards/Stories, scenarios (scheduling), API node, LLM Mesh, agents and Agent Hub.
- **Deployment.** A self-hosted server (Linux, macOS; Windows experimental) or Dataiku Cloud. The "desktop" install is a launcher for a localhost server.
- **Pricing.** The Free Edition is installed on your own infrastructure: up to 3 users, with no deployment, automation or governance (per third-party summaries of Dataiku's plans page). There is a 14-day managed trial; paid tiers are quote-based.\[22\]
- **2026 releases.**
  - 14.4 (Feb): Structured Visual Agents, Agent Review, TFT/NHITS/TabICL.\[5\]\[6\]
  - 14.5 (Apr): Claude Code in Code Studios, Extract Fields, Process Mining.\[4\]
  - 14.6 (May): Python 3.12 built-in env, SharePoint agents.\[5\]\[6\]
  - 14.7 (June): Cobuild.\[5\]
  - The docs site now says "DSS 15 documentation", so recheck before the defense.\[4\]
- **What it lacks (to our knowledge).** No client-side browser compute. No visual neural-network *layer* canvas synced to code (DL architectures are hand-written Keras/PyTorch). No VRAM pre-flight or shape inference, and no laptop-native CUDA without server admin.

**Databricks (D)**
- **What it is.** Lakeflow, notebooks, AutoML, MLflow, Unity Catalog, Mosaic AI, Genie/assistant, dashboards and Apps. Cloud only.
- **Free Edition** (replaced Community Edition):\[8\]
  - Free forever, but for non-commercial use only.\[7\]\[23\]
  - Serverless-only, with one workspace and one metastore.\[24\]
  - No R/Scala and no SSO/SCIM.\[24\]
  - If you exceed the quota, compute shuts down for the rest of the day, "or in extreme cases, the rest of the month".\[25\]
  - Inactive accounts may be deleted.\[23\]
- **What it lacks.** Offline/air-gapped laptop use, local GPU and a visual DL canvas.

**Snowflake ML / Cortex (D for enterprise data teams)**
- **What it is.** Notebooks, CPU/GPU Container Runtime, experiments, ML Jobs, model registry, observability and the Cortex Code agent (from earlier analysis).
- **Pricing.** Cloud and consumption-priced (nv). No offline or local hardware.

**Other enterprise platforms (nv)**

| Platform | Notes |
|---|---|
| AWS SageMaker (Unified Studio, Canvas, Studio Lab) | Cloud only; Studio Lab is a free notebook with limited sessions |
| Google Vertex AI | AutoML, Workbench, Pipelines, Gemini tooling; cloud only |
| Azure ML Designer + Microsoft Fabric | Designer is the closest enterprise drag-and-drop precedent, but it is cloud-executed and works at component level, not tensor-layer level |
| IBM watsonx.ai, DataRobot, H2O.ai (H2O-3 open source), Domino, SAS Viya, Palantir Foundry/AIP | Enterprise, quote-priced; outside DLWΛY's segment |
| Alteryx Designer (A) | Commercial Windows desktop ETL/analytics; weak in DL |

### 2.2 Free desktop visual workbenches (closest to DLWΛY Desktop)

**KNIME Analytics Platform (D, the most important rival)**
- **What it is.** Free, open-source (GPL) Eclipse-based desktop for Windows/macOS/Linux.\[26\] It has thousands of nodes, Python/R integration, Keras DL nodes (60+ layer nodes, from earlier analysis) and K-AI (since 5.4). Latest is 5.8.3 (2026, per download mirrors).\[10\]
- **Pricing.** The free desktop has no built-in scheduling. KNIME's own pricing page lists:
  - Community Hub Pro: from $19/month, with 120 runtime credits, then $0.025 per vCore minute.
  - Team: from $99/month with 3 members included; extra members are $49/month each.
  - Business Hub: pricing on request.
- **What it lacks (to our knowledge).** No browser compute. Its DL nodes are Keras-era and not synced to editable PyTorch code. No VRAM pre-flight or OOM recovery.

**Orange Data Mining (D for education)**
- **What it is.** Free and open source (University of Ljubljana), with widget workflows plus text, image-embedding, time-series, geo, network and educational add-ons. Version 3.40.0 (Dec 20, 2025).\[27\]
- **What it lacks.** Layer-level DL training, GPU workflows and deployment.

**Altair AI Studio (formerly RapidMiner; D)**
- **What it is.** Desktop visual ML (Windows/macOS/Linux) with AutoML, forecasting and Python/R. Now under Siemens. Version 2026.1.1 (April 2026).\[28\]
- **Pricing.** Free for non-commercial use with a renewable one-year license; a student edition is available via Altair One.\[29\]\[30\] Altair's own docs (2024.1) say data limits apply to free licenses, and Wikipedia describes the Free Edition as limited to one logical processor and 10,000 data rows. The current figure is unverified.
- **What it lacks.** No PyTorch-synced layer design and no browser compute.

**Weka (A/PA).** Free Java workbench, 3.8.7 (March 2026). DL is limited (Deeplearning4j).\[31\]

### 2.3 Cloud notebooks and collaborative workspaces

- **Google Colab (D for students).**
  - Free T4 GPU when available, with 12-hour maximum sessions and about a 90-minute idle disconnect. There is no published fixed GPU quota (access "fluctuates", per Google's FAQ as summarized by third parties).\[32\]\[33\]\[34\]
  - The Data Science Agent (since March 2025) builds notebooks from prompts.\[34\]
  - Pro is $9.99/month for 100 compute units and Pro+ is $49.99/month for 600, per Google's signup page as read by gpuperhour.com (Sept 2026).
  - No offline use, no local GPU, no canvas.
- **Kaggle Notebooks (D/A).** Kaggle's own GPU tips page says users get "up to 30 hours per week of GPU", with sessions up to 9 hours and a 60-minute idle timeout. Cloud only.
- **Hex (A).** SQL+Python notebooks and apps with a Notebook Agent and a semantic layer. Community is free (up to 5 projects); Professional $36/editor/month; Team $75/editor/month.\[35\]\[36\] Cloud only and analytics-focused.
- **Deepnote (A).** Collaborative notebooks with an AI agent, MCP notebook operations and VS Code/Cursor extensions.\[36\] Free plan has 3 editors and 5 projects; Team is $39/editor/month billed yearly.\[35\]
- **marimo + molab (PA/A, the strongest browser-native rival).**
  - Reactive .py notebooks that run in the browser via Pyodide\[37\] and export to self-contained WASM HTML.\[38\]\[39\]
  - molab is a free hosted service, and now has GPUs (NVIDIA RTX PRO 6000, per marimo's newsletter).\[40\]\[41\]
  - 2026 additions: WASM threading/multiprocessing adapters, and marimo Glance, which packs notebook code into the URL fragment so it is never sent to a server.\[40\]\[42\]
  - This means "project encoded in a URL, runs client-side" is not novel.
  - It has no canvas, DL layer editor or CUDA desktop app.

### 2.4 Browser/WASM local-first tools (Web Studio rivals)

| Tool | Proves already exists | Lacks vs DLWΛY |
|---|---|---|
| JupyterLite (PA, nv) | Jupyter in browser via Pyodide | Canvas, DL, desktop twin |
| marimo WASM (PA) | Browser notebooks shareable by URL | Canvas, DL |
| PyScript (PA) | Python in HTML (Anaconda; release 2026.7.3)\[43\] | Framework, not workspace |
| Quadratic (PA, nv) | Spreadsheet + Pyodide + SQL | ML training canvas |
| DuckDB-WASM / DuckDB UI (A) | Browser analytical SQL | 4 GB cap; single thread by default\[44\] |
| Teachable Machine (PA, nv) | Zero-install in-browser training (TF.js) | Templates only; no code |
| Transformers.js / ONNX Runtime Web / WebLLM (A) | WebGPU inference (ORT Web WebGPU since 1.17, Feb 2024)\[45\]\[46\] | Libraries; training experimental |
| Netron (A) | Browser + desktop model viewer (ONNX, PyTorch, TFLite, Keras, Safetensors…; v9.3.0, Sept 2026) | View-only; model comparison is an open feature request\[47\]\[48\]\[49\] |

### 2.5 Visual DL builders and node-graph precedents

- **PerceptiLabs (PA).** A GUI↔code TensorFlow modeler that shut down in August 2022. It is the closest prior art, and it was cloud/TF-bound with no hardware awareness.
- **Other visual DL builders.** MATLAB Deep Network Designer (commercial, with analyzer and code generation), Sony Neural Network Console, NVIDIA DIGITS (discontinued) / TAO, Deep Learning Studio, Ennui and Google Visual Blocks (all nv).
- **Node-graph UX precedents.** ComfyUI, Langflow, Flowise, Dify, n8n, Node-RED, Elyra, Ryven and PyFlow. None does tensor-shape-aware DL editing with code sync (to our knowledge).

### 2.6 IDEs, AI coding tools and BI (A, nv)

The adjacent tools here are VS Code, DataSpell/PyCharm, Positron, RStudio, Spyder, Cursor, Claude Code, Copilot, Jupyter AI, LM Studio and Ollama. The implication is that a copilot is table stakes; the only defensible angle is "offline, and it edits the canvas". Do not compete with Power BI, Tableau, Streamlit or Gradio.

### 2.7 MLOps and data-centric tools DLWΛY can absorb (A)

- **MLflow.** 100% open source (Apache 2.0), covering tracking, registry, evaluation and LLM tracing.\[50\] It classically logs to a local `mlruns` directory; newer 3.x docs start a local server.\[51\]\[52\]
- **Weights & Biases** (now CoreWeave, under "CoreWeave Forge Pricing"):
  - Free plan: 5 seats, 5 GB/month.\[53\]
  - Academic: "free forever for academic research", with 200 GB storage.\[53\]
  - The status of the old self-hosted personal tier is unclear.
- **Cleanlab Datalab (open source).** Covers label, outlier, near_duplicate, non_iid, class_imbalance, underperforming_group, null and data_valuation issues.\[54\] It has no dedicated train-test leakage check.
- **Deepchecks (open source).** Train Test Samples Mix, Date Train Test Leakage Duplicates/Overlap, Index Leakage, Feature Label Correlation Change, drift and New Category/New Label.\[55\]
- **FiftyOne.** `compute_visualization()` builds 2D/3D embedding maps, and the Brain is "fully open source" since 1.0. Enterprise adds collaboration and auto-labeling.\[13\]\[14\]\[56\]
- **Code Ocean.** "Compute Capsules" bundle code, data and environment; they are versioned, re-runnable and get a DOI.\[15\]\[57\] Pricing is per contract, and sources disagree on academic free tiers.\[58\]\[59\]\[60\]
- **CodeCarbon.** Free; measures CPU/GPU/RAM power (RAPL, nvidia-smi) and converts it to CO₂eq. Its CPU estimates without RAPL "can be inaccurate".\[61\]\[62\]\[63\]
- **Label Studio Community Edition.** ML backend for pre-labeling. *Automated* active learning is Enterprise-only.\[64\]
- **PyTorch Lightning 2.6.x.** `Tuner.scale_batch_size()` finds "the largest batch size … that does not give an out of memory (OOM) error", and `Tuner.lr_find()` runs an LR range test.\[65\]\[66\]

### 2.8 Paper-to-code and AI-scientist prior art (PA)

- **PaperCoder.** Paper2Code (KAIST + DeepAuto.ai, arXiv 2504.17192) is a multi-agent planning → analysis → coding pipeline that generates repositories from ML papers. It is evaluated on a 90-paper benchmark (NeurIPS/ICML/ICLR) and PaperBench.\[67\]\[68\]\[69\]
- **Others (nv).** Sakana AI Scientist, Agent Laboratory, AIDE/MLE-bench agents and Colab's Data Science Agent.
- **What this means for DLWΛY.** "Paper → code" is not novel. "Paper → *runnable canvas project on your own GPU* + paper-vs-reproduction table" is a defensible integration.

---

## 3. Master Comparison Matrix

✅ native · 🟡 partial / via plugins or code · ❌ absent (to our knowledge) · ? not verified

| Capability | DLWΛY (planned) | Dataiku | Databricks | Snowflake | SageMaker/Vertex/AzureML | KNIME | Orange | Altair AI Studio | Colab/Kaggle | Hex/Deepnote | marimo | Teachable Machine | PerceptiLabs (dead) | MATLAB DND |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Client-side browser compute | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ❌ | ❌ |
| Native desktop app | ✅ (Tauri) | 🟡 (localhost launcher) | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ | ❌ | 🟡 | 🟡 | ❌ | ✅ | ✅ |
| Fully offline / air-gapped | ✅ | 🟡 | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ | ❌ | ❌ | ✅ | 🟡 | ? | ✅ |
| Visual workflow canvas | ✅ | ✅ | 🟡 | ❌ | 🟡 (Azure Designer) | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | 🟡 | ✅ | ✅ |
| Bidirectional visual↔code sync | ✅ (subset) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | 🟡 |
| Visual DL layer design | ✅ | ❌ | ❌ | ❌ | ❌ | 🟡 (Keras nodes) | ❌ | 🟡 | ❌ | ❌ | ❌ | 🟡 | ✅ | ✅ |
| Shape inference / VRAM pre-flight | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | 🟡 | 🟡 |
| Local CUDA training | ✅ | 🟡 (server) | ❌ | ❌ | ❌ | 🟡 | ❌ | 🟡 | ❌ | ❌ | 🟡 | ❌ | 🟡 | ✅ |
| BI dashboards | 🟡 | ✅ | ✅ | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 | ❌ | ✅ | 🟡 | ❌ | ❌ | ❌ |
| Scheduling | 🟡 | ✅ (paid) | ✅ | ✅ | ✅ | 🟡 (Hub) | ❌ | 🟡 | ❌ | ✅ (paid) | ❌ | ❌ | ❌ | ❌ |
| Deployment / export | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 🟡 | ✅ | ❌ | 🟡 | 🟡 | ✅ | 🟡 | ✅ |
| Experiment tracking | planned | ✅ | ✅ | ✅ | ✅ | 🟡 | ❌ | 🟡 | ❌ | ❌ | ❌ | ❌ | 🟡 | 🟡 |
| AI copilot / agent | ✅ (offline) | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | 🟡 | ✅ | ✅ | ✅ | ❌ | ❌ | 🟡 |
| Paper → baseline | planned | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Free tier | ✅ | 3 users, no deploy | Non-commercial, quotas | Trial | Limited | Free desktop | Free | Non-commercial | Dynamic GPU | Limited | Free | Free | — | Paid |

The rows that only DLWΛY fills (client-side compute + native desktop + DL code sync + VRAM pre-flight + paper→baseline) are the slide. Everything else is table stakes, where DLWΛY reaches parity at best.

---

## 4. Gap Analysis

### 4.1 Table stakes DLWΛY currently lacks

| Gap | Who has it | Minimum viable version |
|---|---|---|
| Experiment tracking + registry | MLflow, W&B, Dataiku, Databricks | Local SQLite run store, metric overlay, tags |
| .py/.ipynb export (and import) | All notebook tools | Clean canvas → .py/.ipynb |
| ONNX export | Most frameworks; Dataiku (MLflow/PMML) | `torch.onnx.export` + ORT validation |
| Basic explainability | Dataiku, Databricks, Azure ML | SHAP (tabular), Grad-CAM (CNN) |
| Data-quality checks | Dataiku Data Quality, Great Expectations, Deepchecks | Null %, ranges, schema, duplicates as nodes |
| Basic HPO | Dataiku/Databricks AutoML, Optuna | Optuna sweep, early stopping, single GPU |
| Git integration + templates | Dataiku, Deepnote, Hex, KNIME Hub | Text project folder; 6–8 starter projects |

### 4.2 White space (none or almost none offer it natively)

| Capability | Closest existing | Why DLWΛY can own it |
|---|---|---|
| One project across browser WASM and native CUDA | marimo (no GPU desktop app) | Core architecture |
| Tensor-shape-aware DL canvas | MATLAB DND (commercial), PerceptiLabs (dead) | Owns the canvas |
| VRAM/time pre-flight from canvas + GPU | Lightning batch finder, torchinfo (code-only) | Canvas + hardware |
| Mid-run OOM recovery with resume, visible in UI | Lightning (up-front search only) | Owns the training loop |
| Capsule with one-click local Verify diff | Code Ocean (cloud) | Local + same format |
| Paper → runnable canvas + reproduction table | PaperCoder (repo only) | Canvas + local runner |
| Static page running inference on viewer's device | Teachable Machine, marimo WASM HTML | ORT Web + generated page |
| Air-gap proof (live egress log = 0) | None found | Desktop controls network |

---

## 5. Module / Feature Catalogue

**Tags:** **[F1-#n]** = earlier file #1 · **[F2-#n]** = earlier file #2 · **[F2-cheap]** = file #2 cheap wins · **[F2-skip]** = file #2 skip/reframe · **[NEW]** = this research.

**Effort (2 people):** S ≤1 week · M 2–4 weeks · L 1–2 months · XL >2 months.

**Priority:** P0 must-have · P1 high · P2 stretch · P3 future work.

### 5.1 P0 — Must-have core

**M1. Live Shape Inference on the Canvas** [F2-#2]
- **What it does.** As nodes connect, tensor shapes propagate. Mismatched edges turn red with a plain-language reason ("Linear expects 512, got 3136"), and one click inserts Flatten/Reshape/an adapter. It is the clearest proof that the visual layer adds value over code.
- **Competitors.** MATLAB DND has an analyzer (commercial, nv) and PerceptiLabs had previews (dead). Not found in KNIME, Dataiku, Orange or Azure Designer.
- **Build.** Effort S–M. Platform: both, as TypeScript propagation over the supported layers; Desktop also verifies with a PyTorch meta-device dry run.
- **Priority: P0.** Cheap, highly demoable, unique among free tools. Differentiation: High; risk: Low.

**M2. "Will It Fit?" Hardware-Aware Pre-flight + Training Planner** [F2-#1 + F1-#4]
- **What it does.** Reads the architecture, batch size, precision and detected GPU (VRAM, CUDA). It predicts parameter and activation memory, FLOPs and rough time per epoch, then recommends batch size, AMP, gradient accumulation or checkpointing. Students on 4–8 GB laptop GPUs hit OOM constantly, and this answers the problem before they press Run.
- **Competitors.** Lightning's `Tuner.scale_batch_size()` finds the largest non-OOM batch by trial runs (code-only). torchinfo/fvcore count parameters and FLOPs (nv). No visual predictive pre-flight found.
- **Build.** Effort M (analytical estimate plus a 2–3 step measured probe). Platform: the estimate runs in both; calibration and GPU detection are Desktop-only, and Web uses coarse WebGPU adapter limits.
- **Priority: P0.** The best one-minute demo. Differentiation: High; risk: Medium (show ±20–30% ranges).

**M3. Dual-Runtime Project Handoff ("Open in Desktop / Scale to GPU")** [core + F1-#14 rescoped]
- **What it does.** One manifest holds the canvas graph, generated code, dataset manifest with hashes, a pinned env spec and safetensors/ONNX weights. It opens unchanged in Web Studio (small data, CPU/WebGPU) and Desktop (PyTorch + CUDA). "Scale to GPU" simply means "open in Desktop and run on CUDA". Do not attempt a multi-target compiler in the FYP.
- **Competitors.** marimo is closest (same .py runs in WASM or on a local server) but has no CUDA desktop app or canvas.
- **Build.** Effort L. Platform: both.
- **Priority: P0.** Without it the headline claim is false. Differentiation: High; risk: High. Pyodide can't run PyTorch, so the browser side runs a different backend generated from the same graph, and the layer subset must be restricted.

**M4. Reproducibility Capsule + "Verify" Button** [F1-#10 + F1-#11 + F2-#4, merged]
- **What it does.** Every run saves a capsule: dataset hashes, preprocessing graph, code, env lock, seeds, hardware/CUDA, git commit, metrics and weights. The project format *is* the capsule. "Verify" re-runs and diffs metrics within a tolerance, and a short Methods paragraph and model card are auto-generated.
- **Competitors.** Code Ocean Compute Capsules (cloud, contract-priced) are the prior art.\[58\] MLflow/W&B log runs but have no one-click local re-run-and-diff. Dataiku is partial (bundles).
- **Build.** Effort M for v1; L with model cards. Platform: both, with Verify on Desktop.
- **Priority: P0 (v1).** It directly serves the "non-reproducible research" problem. Differentiation: Medium–High; risk: Medium (GPU nondeterminism, so promise tolerance, not bit-exactness).

**M5. Local Experiment Tracker with Statistical Rigor** [F2-#5 + NEW]
- **What it does.** A serverless run table (SQLite in the project) with metric overlays, run diff and tags. It supports multi-seed runs with mean ± 95% CI and a paired bootstrap/Wilcoxon test that answers "is A really better than B?". Most student work reports single-seed numbers.
- **Competitors.** MLflow (open source, local) and W&B (free and academic tiers) track runs,\[70\]\[71\] but significance testing is not a built-in default (to our knowledge). Dataiku has a statistical-tests recipe (since DSS 12),\[72\] not per-run model comparison.
- **Build.** Effort S–M. Platform: both (SQLite-WASM/OPFS in Web).
- **Priority: P0.** Table stakes plus a small rigor differentiator. Differentiation: Medium; risk: Low.

**M6. Clean .py/.ipynb Export + ONNX Export** [F2-cheap + table stakes]
- **What it does.** Any canvas exports to idiomatic, pinned PyTorch scripts or notebooks and to ONNX validated with ONNX Runtime. This kills the lock-in objection.
- **Build.** Effort S. Platform: both (ONNX on Desktop first).
- **Priority: P0.** Differentiation: Low; risk: Low.

### 5.2 P1 — High priority (standout differentiators)

**M7. Automatic CUDA OOM Recovery** [F1-#5]
- **What it does.** Catches `torch.cuda.OutOfMemoryError` and frees the cache. It then retries from the last checkpoint with a halved batch plus gradient accumulation (same effective batch), escalating to AMP and then gradient checkpointing. Every step is logged on the run timeline.
- **Competitors.** Lightning's BatchSizeFinder searches up-front; Hugging Face Accelerate has an executable-batch-size helper (nv). No UI-level mid-run recovery found.
- **Build.** Effort M. Platform: Desktop only (a browser OOM is a tab crash).
- **Priority: P1.** A great live demo paired with M2. Differentiation: High; risk: Medium.

**M8. Leakage & Data-Health Scanner** [F1-#9 + F2-#8 + part of F1-#6]
- **What it does.** Before training, PrepFlow runs:
  - exact and near-duplicate train/test detection;
  - target-leakage screening (single-feature AUC ≈ 1.0);
  - temporal leakage and group/patient leakage checks;
  - label-noise flags.

  It then outputs a Dataset Integrity Report with a score. Leakage is the most common reason student results are invalid.
- **Competitors.** Deepchecks has Train Test Samples Mix, Date Train Test Leakage and Index Leakage.\[55\] Cleanlab covers label/outlier/near-duplicate/non-IID issues\[54\] but has no explicit leakage check. Dataiku is weak here (to our knowledge).
- **Build.** Effort M. Platform: both (Cleanlab/Deepchecks on Desktop, DuckDB-WASM checks in Web).
- **Priority: P1.** Frame it as "zero-setup, automatic, in the flow", not as novel. Differentiation: Medium; risk: Low.

**M9. Paper → Baseline Scaffold (scoped)** [F1-#1 rescoped]
- **What it does.** The user uploads a PDF and an LLM extracts an editable "experiment card": architecture, dataset, splits, optimizer, LR, batch size, epochs, augmentation, loss, metrics and reported results. After the user reviews it, DLWΛY generates a runnable canvas project and, after training, a paper-vs-reproduction table. Scope it to standard-layer image/tabular classification papers.
- **Competitors.** PaperCoder generates repos, not executable UI projects; AI-scientist agents (nv). No platform found that turns a paper into a runnable visual project on local hardware.
- **Build.** Effort L. Platform: extraction in both (Desktop local LLM or API key); training on Desktop.
- **Priority: P1.** The signature research feature, so demo it on 2–3 curated papers. Differentiation: High (as an integration); risk: High.

**M10. Training X-ray with Suggested Fixes (ML Debugger)** [F2-#3 + F1-#20, merged]
- **What it does.** Hooks log per-layer gradient norms and activation histograms. Rules detect dead ReLUs, vanishing/exploding gradients, overfitting gaps and a bad LR. Findings are highlighted *on the canvas node* with evidence and a suggested change (BatchNorm, lower LR, dropout). Auto-running the suggested experiment is a P2 extension.
- **Competitors.** TensorBoard/W&B show histograms but don't map diagnoses onto a visual architecture.
- **Build.** Effort M. Platform: Desktop primarily.
- **Priority: P1.** Unique because DLWΛY owns the canvas. Differentiation: High; risk: Medium.

**M11. Share Model as a Static Web App** [F2-#6 + light F1-#12]
- **What it does.** Exports to ONNX, optionally int8-quantizes, and generates one static HTML/JS page running inference on the *viewer's* device via ONNX Runtime Web (WebGPU, with WASM fallback). It also shows an fp32-vs-int8 accuracy/size/latency table.
- **Competitors.** Teachable Machine (template models only), marimo WASM HTML, and Gradio/Spaces (which need a server). None found for custom visual-trainer models.
- **Build.** Effort M. Platform: both.
- **Priority: P1.** Top demo material. Differentiation: Medium–High; risk: Low–Medium (ORT Web WebGPU op coverage).

**M12. Offline Copilot That Edits the Canvas** [F2-cheap + existing 2.9]
- **What it does.** Runs on Ollama/llama.cpp on Desktop or WebLLM in the browser (small models), with an optional API key. Its tools are scoped to DLWΛY actions ("add a Conv block", "explain this error"), and it never calls the network in air-gapped mode.
- **Competitors.** Every competitor has a copilot (Dataiku Cobuild/Claude Code, Databricks Genie, KNIME K-AI, Colab Data Science Agent, Hex/Deepnote agents).\[5\]\[9\]\[34\] Few are offline-first (to our knowledge).
- **Build.** Effort M. Platform: both.
- **Priority: P1.** Table stakes as a copilot; a differentiator only when offline and canvas-native. Risk: Medium (weak small models).

**M13. Automatic Error Analysis** [F1-#19]
- **What it does.** Shows top confusion pairs, hardest samples, per-class metrics, calibration and failure clusters (k-means on penultimate embeddings), all clickable back to rows.
- **Competitors.** Dataiku has error analysis for visual ML; FiftyOne does it for CV.\[73\] Not integrated with a DL canvas elsewhere (to our knowledge).
- **Build.** Effort M. Platform: both.
- **Priority: P1.** Frame it as zero-setup. Differentiation: Medium; risk: Low.

**M14. Low-Resource / Low-Bandwidth Mode** [NEW]
- **What it does.** Resumable, chunked Kaggle/HF downloads; an offline wheel/conda cache on USB or LAN; CPU-only and low-VRAM presets; dataset subsampling. Directly relevant to Pakistani students facing load-shedding and metered bandwidth.
- **Competitors.** Not found (Colab and Kaggle assume connectivity).
- **Build.** Effort S–M. Platform: mostly Desktop; OPFS resumable downloads in Web.
- **Priority: P1.** Cheap and locally meaningful. Differentiation: Medium; risk: Low.

### 5.3 P2 — Stretch (only if the core is solid by month 4)

| ID | Module (origin) | What it does and why it matters | Competitor coverage | Effort | Platform | Priority justification |
|---|---|---|---|---|---|---|
| M15 | Air-gap proof mode + local PII scanner [F2-#7] | Desktop egress block with a live network log showing zero connections; local regex/NER masking of names, CNICs, phones and emails. Turns the healthcare/defense claims into evidence | Dataiku air-gapped installs exclude some AI services (earlier analysis); no live egress proof found | S–M | Desktop | Strong positioning, lower demo priority |
| M16 | Energy & carbon per run [F2-cheap] | CodeCarbon/NVML kWh and CO₂eq per run beside accuracy | CodeCarbon library; rarely first-class in UIs | S | Desktop | Cheap slide; CPU estimates are rough |
| M17 | Research report generator [F1-#18] | Markdown/LaTeX (IEEE) Methods, results with CIs, confusion figures, limitations stub | Dataiku model docs (reframe); no local LaTeX tool found | M | Both | Pairs with M4/M5 |
| M18 | Ablation generator [F1-#17] | Select components; auto-create removal variants; queue; LaTeX ablation table with CIs | None native found; manual with W&B sweeps | M | Desktop | Unique, but needs M5 + M24 |
| M19 | Model surgery (head-swap only) [F1-#3] | Import torchvision/timm or ONNX via torch.fx into the canvas; replace head, freeze, add adapters; export PyTorch. Full .pth reconstruction is impossible (no architecture in a state_dict) | Netron views but cannot edit | L | Desktop | High value, high risk |
| M20 | Embedding Lab [F1-#8] | UMAP/PCA 2D/3D maps colored by label/error; lasso to relabel or remove | FiftyOne (open source), Nomic, Renumics, Orange | M | Both | Mature elsewhere; integration only |
| M21 | Data-centric loop [F1-#6] | Label issues → review grid → new dataset version → retrain → compare | Cleanlab, FiftyOne, Lightly | M | Desktop | Needs M8, M13, M25 |
| M22 | Basic explainability [F2-skip, reframed] | SHAP (tabular), Grad-CAM/saliency (CNN) in one click | Dataiku, Databricks, Azure ML; Captum/SHAP libraries | S–M | Desktop (+Web tabular) | Parity, "zero-setup and local" |
| M23 | VRAM-aware visual HPO sweeps [NEW] | Search-space ranges on node properties → Optuna with pruning; M2 rejects trials that won't fit | Optuna, W&B Sweeps, Ray Tune, AutoML; VRAM-aware pruning not found | M | Desktop | Table stakes with a twist |
| M24 | Single-GPU job queue / overnight mode [NEW] | Queue, pause/resume via checkpoints, pause on battery or high GPU temperature | Cloud schedulers, SLURM; nothing laptop-native found | M | Desktop | Enables M18/M23 |
| M25 | Dataset versioning + visual diff [NEW] | Content-hash manifests; rows added/removed, label and distribution changes | DVC, lakeFS, platform lineage (nv) | M | Both | Hashing is already inside M4 |
| M26 | Script/notebook → canvas import [NEW] | Parse simple `nn.Module` code from .py/.ipynb into nodes; reuses the sync parser | None found for PyTorch (PerceptiLabs was TF) | M–L | Both | Unique, but only a constrained subset |
| M27 | MCP server [NEW] | Expose runs/training/canvas actions to Claude Code, Cursor or local agents | Dataiku (native MCP), Deepnote (MCP), Colab (third-party report) | S–M | Desktop | Becoming table stakes in 2026 |
| M28 | Remote compute attach / Colab bridge [NEW] | SSH to a university GPU server, or export a ready-to-run Colab/Kaggle notebook and import results back | VS Code Remote, marimo SLURM docs | M (export S) | Desktop | Honest answer to "no GPU" |
| M29 | Learning mode [F2-cheap] | "Explain this node" with the student's own shapes and data | Orange educational widgets, TF Playground | S–M | Both | Education audience |
| M30 | Model compression studio [F1-#12] | Distillation, pruning, quantization; accuracy/size/latency Pareto; "best under 20 ms" | Olive, Optimum, NNCF, TensorRT (nv) | L | Desktop | The light version already lives in M11 |
| M31 | Plugin / custom-node SDK [NEW] | Python function + JSON port schema = new node | KNIME, Orange, Dataiku, ComfyUI ecosystems | M | Both | Keeps the architecture clean |
| M32 | Model comparison diff [NEW] | Canvas diff + hyperparameter diff + metric deltas with CIs + per-sample disagreements | W&B/MLflow compare metrics; Netron comparison is an open request | S–M | Both | Cheap after M5 |
| M33 | Git + canvas diff [NEW] | Diff-friendly project text; commit from UI; visual canvas diff | Dataiku, Deepnote, Hex (text diff) | M | Desktop | Collaboration credibility |

### 5.4 P3 — Future work (mention, don't build)

| ID | Module (origin) | Small description | Who has it | Effort | Why P3 |
|---|---|---|---|---|---|
| M34 | Autonomous Experiment Scientist [F1-#2] | Objective-driven agent plans, runs and analyzes experiments | AI Scientist, Agent Laboratory, AIDE (nv) | XL | Needs M5+M23+M24; unreliable with local LLMs. Revised down from earlier #2 |
| M35 | Active Learning Studio [F1-#7] | Uncertainty/margin/core-set acquisition + embedding view | Label Studio (automated AL is Enterprise-only), modAL, Lightly | L | Needs annotation UI |
| M36 | Multimodal builder [F1-#16] | Image+text+tabular+audio samples; fusion canvas | Ludwig (nv) | XL | Scope explosion |
| M37 | SAM-assisted annotation [NEW] | Boxes/masks with model pre-labels | Label Studio, CVAT | L | Integrate via export |
| M38 | Framework translation [F1-#15] | PyTorch↔TF↔ONNX↔TF.js with op report | tf2onnx, onnx2tf (nv) | L–XL | TF is now maintenance-focused; M6 covers 80% |
| M39 | Edge multi-device benchmark [F1-#13] | CPU/CUDA/Apple/Android/iOS/WebGPU latency | Qualcomm AI Hub, Edge Impulse (nv) | L | Hardware access; demo via M11 |
| M40 | LoRA/QLoRA fine-tune studio [NEW] | Visual LoRA config + VRAM plan | Unsloth, Axolotl, LLaMA-Factory, Dataiku | L | Different product; earlier file deferred it |
| M41 | Offline RAG over papers/project [NEW] | Local vector index for copilot | AnythingLLM, Open WebUI, Dataiku | M | Copilot extension |
| M42 | Cell-level lineage [NEW] | Chart value → source rows | Platform lineage (dataset level, nv) | L | Hard in general |
| M43 | P2P LAN collaboration (CRDT/WebRTC) [NEW] | Serverless co-editing | Hex, Deepnote (server) | L–XL | Earlier file cut it; agree |
| M44 | Federated learning / DP (Opacus) [NEW] | Privacy-preserving training | Flower, Opacus (nv) | L–XL | Research-grade |
| M45 | Encrypted capsules + audit export [NEW] | AES projects, audit PDF | Dataiku Govern (paid) | M | Post-v1 regulated users |
| M46 | Classroom / auto-grading mode [NEW] | Distribute capsule, auto-grade metrics | nbgrader, Kaggle InClass (nv) | M–L | Great follow-up FYP |
| M47 | Time-series studio [NEW] | Lags, backtesting, forecasting | Dataiku (TFT/NHITS 14.4), KNIME, Altair | L | Competitors strong |

---

## 6. Consolidated Priority Table (sorted)

| Priority | ID | Module | Origin | Effort | Differentiation | Demo value | Risk | Platform |
|---|---|---|---|---|---|---|---|---|
| P0 | M3 | Dual-runtime project handoff | Core + F1-#14 | L | High | High | High | Both |
| P0 | M1 | Live shape inference | F2-#2 | S–M | High | Very high | Low | Both |
| P0 | M2 | Will-it-fit pre-flight | F2-#1, F1-#4 | M | High | Very high | Medium | Both (calib. Desktop) |
| P0 | M4 | Capsule + Verify (v1) | F1-#10/#11, F2-#4 | M | Med–High | High | Medium | Both |
| P0 | M5 | Local tracker + multi-seed stats | F2-#5 + NEW | S–M | Medium | Medium | Low | Both |
| P0 | M6 | .py/.ipynb + ONNX export | F2-cheap | S | Low | Medium | Low | Both |
| P1 | M7 | OOM recovery | F1-#5 | M | High | Very high | Medium | Desktop |
| P1 | M8 | Leakage & data-health scanner | F1-#9, F2-#8 | M | Medium | High | Low | Both |
| P1 | M9 | Paper → Baseline (scoped) | F1-#1 | L | High | Very high | High | Both/Desktop |
| P1 | M10 | Training X-ray + debugger | F2-#3, F1-#20 | M | High | High | Medium | Desktop |
| P1 | M11 | Static web-app export | F2-#6 | M | Med–High | Very high | Low–Med | Both |
| P1 | M12 | Offline canvas copilot | F2-cheap | M | Low–Med | High | Medium | Both |
| P1 | M13 | Error analysis | F1-#19 | M | Medium | Medium | Low | Both |
| P1 | M14 | Low-bandwidth mode | NEW | S–M | Medium | Medium | Low | Desktop (+Web) |
| P2 | M15–M33 | Stretch modules (Section 5.3) | Mixed | S–L | Varies | Varies | Low–High | Mostly Desktop |
| P3 | M34–M47 | Future work (Section 5.4) | F1-#2/#7/#13/#15/#16 + NEW | L–XL | Varies | Varies | High | — |

---

## 7. Top Picks

### 7.1 Overall top 8 (revised from the earlier lists)

1. **M3 Dual-runtime handoff.** #1 in the earlier top-6 and still #1, because it is the thesis.
2. **M1 Live shape inference.** Earlier R1; confirmed white space.
3. **M2 Will-it-fit pre-flight.** Lightning's finder is code-only and trial-based, so a visual *predictive* version is distinct.
4. **M7 OOM recovery.** Together with M2 it tells a "never OOM again" story.
5. **M4 Capsule + Verify.** In both earlier top lists; position it against Code Ocean as local, free and one-click.
6. **M8 Leakage scanner.** Earlier "Dataset Forensics". Useful but not novel (Deepchecks), so frame it as integration.
7. **M9 Paper → Baseline.** Earlier #1, now #7 and scoped down, because PaperCoder exists and the LLM risk is high. Still the best "wow" for a research committee.
8. **M11 Static web-app export.** Uses the browser for what it does well (inference).

**Revised down from the earlier lists:**
- Autonomous Experiment Scientist → P3 (needs a tracker, queue and sweeps first).
- Model Surgery + Ablation → P2.
- Active Learning → P3 (Label Studio covers pre-labeling).

### 7.2 Best "demo in one minute"

1. Connect Conv → Linear and the edge turns red with an explanation. Click "Fix" and a Flatten appears (M1).
2. Run "Will it fit?" on a 4 GB RTX 3050 laptop. It predicts OOM at batch 128 and suggests batch 32 + AMP + accumulation 4 (M2). Run at 128 anyway and watch auto-recovery (M7).
3. Open the project in Chrome with nothing installed and train a tiny model. Click "Open in Desktop" and train on CUDA (M3).
4. Export a static HTML page and open it on a committee member's phone (M11).
5. Load a dataset with duplicated test rows; the Data Health Score flags it before training (M8).

Table stakes for credibility are M5, M6, M22, the data-quality checks inside M8, M12, templates and documented layer limits.

---

## 8. Phased Roadmap (2 people, ~6 months)

**Release 1 — "Core Loop" (Months 1–2.5)**
- Project manifest (M3 foundation).
- Canvas ↔ PyTorch code for a constrained layer subset (Linear, Conv2d, pooling, BatchNorm, Dropout, activations, Flatten, residual add).
- **M1** shape inference and **M2** analytical pre-flight.
- Data Hub v1 (CSV/Parquet/images, Kaggle/HF download; DuckDB-WASM on Web, native DuckDB on Desktop).
- PrepFlow v1 and Train & Evaluate v1.
- **M5** tracker (single-seed) and **M6** export.

**Release 2 — "Desktop Power + Trust" (Months 2.5–4.5)**
- Tauri Desktop with a Python sidecar, CUDA detection and calibrated M2.
- **M7** OOM recovery and **M10** X-ray (4–5 rules).
- **M8** leakage scanner and **M4** capsule v1 with Verify.
- **M5** multi-seed CIs and **M13** error analysis.

**Release 3 — "Research & Share" (Months 4.5–6)**
- **M9** Paper → Baseline on 2–3 curated papers.
- **M11** static web-app export.
- **M12** offline copilot (5–8 canvas tools).
- **M14** low-bandwidth mode.
- Stretch: M15, M16, M17.
- Final month: feature freeze, thesis, user tests with 5–10 NUST students and a demo video.

**Changes from the earlier placement:** shape inference and pre-flight stay in R1. The tracker moves into R1, and the capsule moves up from R3 to R2 because Verify needs Desktop. Paper → Baseline joins R3, and PII/air-gap becomes stretch.

---

## 9. Cut or Defer

| Cut/defer | Reason |
|---|---|
| Full BI layer vs Power BI/Tableau | Huge scope; keep experiment/dataset dashboards + export |
| Event-driven ETL "without Airflow" and incremental warehousing | Large surface; at most simple scheduled re-runs on Desktop |
| DB connectors in Web mode | Browsers cannot open raw TCP to Postgres/MySQL/SQL Server/MongoDB; Desktop only |
| TensorFlow/Keras as first-class Desktop backend | TF moved to a maintenance-focused commitment (2.21, March 2026);\[17\] PyTorch first, sklearn second |
| Real-time / P2P collaboration, distributed training | Earlier file cut them; agree |
| Fine-tune studio, RAG builder, agent builder | Different category; Dataiku/Databricks lead |
| AI scientist, active learning, multimodal, framework translation, edge benchmark, federated/DP | P3 future work |
| Arbitrary bidirectional sync for any Python | Only a constrained subset can round-trip; state it as a design decision |

---

## 10. Positioning & Claims Guidance

### 10.1 Positioning by competitor class

- **Enterprise platforms (Dataiku, Databricks, Snowflake, SageMaker, Vertex AI, Azure ML).** "Governed server/cloud platforms for organizations; DLWΛY is a zero-account, zero-server workspace on hardware you own, including fully offline." Concede their breadth.
- **Desktop visual tools (KNIME, Orange, Altair, Alteryx).** "Excellent for classical ML/ETL; DLWΛY focuses on deep-learning architecture design. Its canvas is synced to PyTorch code and aware of shapes and VRAM, with a zero-install browser twin." Concede that KNIME is free, mature and far broader.
- **Cloud notebooks (Colab, Kaggle, Hex, Deepnote, molab).** "They rent a GPU with session limits (Colab free: about 12 h, dynamic quotas);\[34\] DLWΛY uses your GPU with no sessions or uploads." Concede their stronger GPUs (hence M28).
- **Browser-WASM tools (JupyterLite, marimo, Quadratic, Teachable Machine).** "They proved client-side Python/ML; DLWΛY adds a DL canvas and a native CUDA twin of the same project." Concede that marimo already does URL-encoded client-side notebooks.
- **MLOps tools (W&B, MLflow, Cleanlab, Deepchecks, Code Ocean).** "DLWΛY integrates proven ideas into the canvas workflow, with zero setup and offline." Cite them as inspirations, not as things DLWΛY beats.

### 10.2 Claims that must NOT be made

- "No single tool combines code + ETL + BI + ML." (Dataiku, Databricks, Snowflake and KNIME all do.)
- "Dataiku costs $50K+/year and is cloud-first." (There is a free self-hosted 3-user edition and on-prem/air-gapped installs; paid tiers are quote-based.)
- "First to run Python/ML in the browser." (Pyodide, JupyterLite, marimo, PyScript and Teachable Machine did it first.)\[43\]
- "First visual NN builder with code sync." (PerceptiLabs did it, shut down in 2022; MATLAB DND generates code.)
- "First paper-to-code system." (PaperCoder, 2025.)
- "Bit-exact reproducibility." (Claim "verifiable within tolerance".)
- "Runs any PyTorch model in the browser." (Pyodide has no PyTorch.)
- "Any dataset size in the browser." (WASM 4 GB cap; DuckDB docs say browsers may be stricter.)
- "GPU acceleration on every browser." (WebGPU on Linux and parts of Firefox is still limited as of Sept 2026.)\[3\]\[74\]
- "Replaces Power BI / Airflow."

### 10.3 Safe claims (with evidence)

- "To our knowledge, DLWΛY is the only workspace whose same project file runs client-side in the browser and natively on local CUDA." (Matrix; marimo is closest, with no CUDA desktop app or canvas.)
- "Unlike Databricks Free Edition (serverless-only, non-commercial, daily quotas) and Colab Free (dynamic GPU, about 12 h sessions), DLWΛY has no quotas because it runs on your hardware."\[7\]\[34\]\[75\]
- "Unlike Dataiku's Free Edition (no deployment or automation), DLWΛY includes export and deployment at no cost."
- "DLWΛY predicts VRAM fit before training and recovers from OOM automatically; existing tools (Lightning's batch-size finder) do this in code by trial and error."
- "Leakage detection inspired by Deepchecks' Train Test Samples Mix and Date Leakage checks, built into data prep with no setup."\[76\]\[77\]
- "A capsule that follows Code Ocean's compute-capsule idea, but runs locally with one-click verify-and-diff."

---

## 11. Feasibility Risks & Mitigations

| Risk | Current status (late 2026) | Mitigation | Affects |
|---|---|---|---|
| Pyodide memory / no PyTorch | Pyodide 314.0.x (Python 3.14.2, Emscripten 5.0.3; 314.0.7 on Sept 14, 2026); "no wasm64 build"; threading/multiprocessing not functional; PEP 783 accepted\[1\]\[18\]\[19\]\[21\]\[78\] | Pyodide for pandas/sklearn/prep only; DL in browser via JS backends; big data → Desktop | M3, Web |
| TF.js stagnation | @tensorflow/tfjs 4.22.0, published 21 Oct 2024 and still the latest release (tfjs GitHub Releases, Snyk Advisor); TF 2.21 (Mar 6, 2026) maintenance-focused | Treat TF.js as frozen; abstract the backend; ORT Web for inference; evaluate ORT Web training APIs (`--enable-training-apis`, experimental) later | M3, M11 |
| WebGPU coverage | Chrome/Edge 113+ (Windows/macOS/ChromeOS), Android 121+; Firefox 141 (Windows), 145 (Apple Silicon macOS); Safari 26; Linux in progress\[74\] | Fall back to WebGL/WASM CPU; capability detection; recommend Desktop on Linux | Web |
| DuckDB-WASM limits | Single thread by default; 4 GB cap, "browsers may impose even stricter limits"; OPFS DBs can spill past memory_limit (third-party measurement)\[44\]\[79\] | OPFS storage, set memory_limit, sample, route big data to Desktop | Data Hub |
| Browser DB connectivity | No raw TCP from browsers | Desktop-only connectors; Web uses files/HTTP/Parquet | Data Hub |
| One format across runtimes | Pickles not portable | Manifest + safetensors/ONNX + pinned env + generated code | M3, M4 |
| Bidirectional sync | Arbitrary Python can't round-trip | Generated annotated region; other code becomes "opaque node" | Canvas, M26 |
| Tauri Python packaging | v2 sidecars via `bundle.externalBin` (per-target binaries; PyInstaller example);\[80\] sidecars on mobile unconfirmed | Rust launcher + managed venv/conda; desktop only | Desktop |
| Offline copilot / LLM extraction | Small local models weak at tool use; papers omit details | Narrow structured tools; mandatory review card; curated papers | M12, M9 |
| GPU nondeterminism | cuDNN nondeterministic kernels | Deterministic flags; tolerance-based verify | M4 |
| Scope | 11 modules ≫ 2 people × 6 months | Vertical slice; Section 9 cuts | All |

---

## 12. Caveats

- **Verification depth varies.** Facts were verified from primary or official sources for Dataiku, Databricks, Pyodide, TensorFlow/TF.js, WebGPU, DuckDB-WASM, marimo, PaperCoder and Lightning, and by a subagent for Cleanlab, Deepchecks, FiftyOne, Code Ocean, W&B, MLflow, CodeCarbon, Netron, Tauri and Label Studio. Pricing for Dataiku, Hex, Deepnote, Colab and Altair is partly third-party. Items marked "(nv)" must be checked before going on slides.
- **Absence claims are "to our knowledge".** Vendors ship fast; Dataiku's docs already say "DSS 15 documentation".\[4\] Recheck the week before the defense.
- **Not confirmed from primary sources, so do not cite as fact:** Colab's official MCP server, W&B's current self-hosted tier, Code Ocean's academic free terms (sources conflict) and Altair's current free-tier data limit (the 10,000-row cap is documented only up to 2024).

## Sources

1. [JavaScript API — Version 314.0.5](https://pyodide.org/en/stable/usage/api/js-api.html)
2. [PyTorch vs TensorFlow: Usage, Popularity and Performance in 2026 - Second Talent](https://www.secondtalent.com/resources/pytorch-vs-tensorflow-usage-popularity-and-performance/)
3. [WebGL 2 or WebGPU Not Supported? How to Fix It in Every Browser (2026)](https://app.cinevva.com/guides/webgl-webgpu-not-supported-fix)
4. [Release notes — Dataiku DSS 15 documentation](https://doc.dataiku.com/dss/latest/release_notes/index.html)
5. [DSS 14 Release notes — Dataiku DSS 15 documentation](https://doc.dataiku.com/dss/latest/release_notes/14.html)
6. [What's new in Dataiku](https://www.dataiku.com/product/product-updates/)
7. [Databricks Free Edition - Databricks Community - 169185](https://community.databricks.com/t5/data-engineering/databricks-free-edition/td-p/169185)
8. [Free Edition](https://www.databricks.com/learn/free-edition)
9. [KNIME Launches K-AI Companion to Enhance Workflow Automation and Transparency - BigDATAwire](https://www.hpcwire.com/bigdatawire/this-just-in/knime-launches-k-ai-companion-to-enhance-workflow-automation-and-transparency/)
10. [KNIME Analytics Platform - Download for Windows - FileHorse](https://www.filehorse.com/download-knime-analytics-platform/)
11. [Datalab: A unified audit to detect all kinds of issues in data and labels - cleanlab](https://docs.cleanlab.ai/stable/tutorials/datalab/datalab_quickstart.html)
12. [Train-Test Samples Mix — Deepchecks Documentation](https://docs.deepchecks.com/stable/nlp/auto_checks/train_test_validation/plot_train_test_sample_mix.html)
13. [FiftyOne Brain — FiftyOne 1.22.1 documentation](https://docs.voxel51.com/brain/)
14. [FiftyOne Release Notes — FiftyOne 1.22.1 documentation](https://docs.voxel51.com/release-notes.html)
15. [Compute Capsules](https://codeocean.com/product/compute-capsules)
16. [Tracking\_Emissions\_from\_ML\_Models\_(Revised).ipynb - Colab](<https://colab.research.google.com/github/climatechange-ai-tutorials/tracking-ml-emissions/blob/main/Tracking_Emissions_from_ML_Models_(Revised).ipynb>)
17. [What's new in TensorFlow 2.21 - Google Developers Blog](https://developers.googleblog.com/whats-new-in-tensorflow-221/)
18. [Pyodide 314.0 Release](https://blog.pyodide.org/posts/314-release/)
19. [Pyodide 314.0 Release](https://x.com/pyodide/status/2064371524338102767)
20. [pyodide-py · PyPI](https://pypi.org/project/pyodide-py/)
21. [Pyodide Python compatibility — Version 0.29.3](https://pyodide.org/en/0.29.3/usage/wasm-constraints.html)
22. [Dataiku Pricing, Plans & Subscription Options](https://zoftwarehub.com/en-bh/products/dataiku/pricing)
23. [Databricks Free Edition limitations - Azure Databricks](https://learn.microsoft.com/en-us/azure/databricks/getting-started/free-edition-limitations)
24. [Databricks Free Edition limitations - Azure Databricks](https://docs.azure.cn/en-us/databricks/getting-started/free-edition-limitations)
25. [community edition limitations](https://docs.databricks.com/aws/getting-started/community-edition-limitations)
26. [KNIME Review (2026): Open-Source Visual Data Science](https://www.modern-datatools.com/tools/knime)
27. [Orange (software)](<https://en.wikipedia.org/wiki/Orange_(software)>)
28. [Altair AI Studio - Download - Softpedia](https://www.softpedia.com/get/Others/Miscellaneous/RapidMiner.shtml)
29. [AI Studio Academic Hub - Altair](https://web.altair.com/academic-hub-ai-studio)
30. [Altair Student Edition](https://web.altair.com/altair-student-edition)
31. [Weka (software)](<https://en.wikipedia.org/wiki/Weka_(software)>)
32. [Understanding Google Colab Free GPU in detail](https://medium.com/data-science-in-your-pocket/understanding-google-colab-free-gpu-in-detail-15074081d494)
33. [Google Colab Free Tier Limits (2026): GPU Hours, T4 & Pricing](https://joshthompson.co.uk/ai/google-colab-2026-guide-free-compute-automations-pro-tips/)
34. [Top Google Colab Alternatives (October 2026): Pricing, Limits, and Availability](https://www.thundercompute.com/blog/colab-alternatives-for-cheap-deep-learning-in-2025)
35. [Hex vs Deepnote: a side-by-side comparison for 2026](https://deepnote.com/compare/hex-vs-deepnote)
36. [Hex vs Deepnote: a side-by-side comparison](https://deepnote.com/blog/hex-vs-deepnote)
37. [Pyodide blog](https://blog.pyodide.org/)
38. [Announcing molab](https://marimo.io/blog/announcing-molab)
39. [WebAssembly HTML - marimo](https://docs.marimo.io/guides/exporting/webassembly_html/)
40. [Newsletter 26](https://marimo.io/blog/newsletter-26)
41. [Run in the cloud with molab - marimo](https://docs.marimo.io/guides/molab/)
42. [marimo is doing a launch week](https://marimo.io/blog/launch-week-1)
43. [PyScript](https://en.wikipedia.org/wiki/PyScript)
44. [DuckDB Wasm Client](https://duckdb.org/docs/current/clients/wasm/overview)
45. [ONNX Runtime](https://onnxruntime.ai/blogs.html)
46. [ONNX Runtime Web unleashes generative AI in the browser using WebGPU](https://opensource.microsoft.com/blog/2024/02/29/onnx-runtime-web-unleashes-generative-ai-in-the-browser-using-webgpu/)
47. [Issues · lutzroeder/netron](https://github.com/lutzroeder/netron/issues)
48. [Releases · lutzroeder/netron](https://github.com/lutzroeder/netron/releases)
49. [netron/ at main · lutzroeder/netron](https://github.com/lutzroeder/netron?search=1)
50. [MLflow - Open Source AI Platform for Agents, LLMs & Models](https://mlflow.org/)
51. [MLflow Tracking Quickstart](https://mlflow.org/docs/3.1.3/ml/tracking/quickstart/)
52. [Quickstart](https://www.mlflow.org/docs/1.20.2/quickstart.html)
53. [CoreWeave Forge Pricing](https://wandb.ai/site/pricing/)
54. [Datalab Issue Types](https://docs.cleanlab.ai/stable/cleanlab/datalab/guide/issue_type_description.html)
55. [Tabular Checks — Deepchecks Documentation](https://docs.deepchecks.com/0.9/checks_gallery/tabular.html)
56. [FiftyOne Enterprise vs Open Source — FiftyOne 1.21.0 documentation](https://docs.voxel51.com/enterprise/overview.html)
57. [Code Ocean for Shareable, Reproducible and Traceable Research Code](https://library.hkust.edu.hk/sc/code-ocean/)
58. [Listing Thumbnail](https://aws.amazon.com/marketplace/pp/prodview-gcpgmz747khn2)
59. [Code Ocean](https://www.re3data.org/repository/r3d100012369)
60. [Code Ocean Pricing 2026: Read This Before the Demo](https://www.spotsaas.com/product/code-ocean/pricing)
61. [RAPL Metrics - CodeCarbon](https://docs.codecarbon.io/latest/explanation/rapl/)
62. [Code Carbon](https://codecarbon.io/)
63. [AI Energy Score](https://huggingface.github.io/AIEnergyScore/)
64. [Label Studio Documentation — Integrate Label Studio into your machine learning pipeline](https://labelstud.io/guide/ml)
65. [Effective Training Techniques — PyTorch Lightning 2.6.1 documentation](https://lightning.ai/docs/pytorch/stable/advanced/training_tricks.html)
66. [Tuner — PyTorch Lightning 2.6.1 documentation](https://lightning.ai/docs/pytorch/stable/api/lightning.pytorch.tuner.tuning.Tuner.html)
67. [Paper2Code: Automating Code Generation from Scientific Papers in Machine Learning](https://arxiv.org/pdf/2504.17192)
68. [Paper2Code: Automating Code Generation from Scientific Papers in Machine Learning](https://www.alphaxiv.org/abs/2504.17192v1)
69. [Paper2Code: Turning Machine Learning Papers into Real-World Code](https://medium.com/@roshni_k06/paper2code-turning-machine-learning-papers-into-real-world-code-c3e3e2a48a39)
70. [Explore Weights & Biases pricing plans](https://www.wandb.com/pricing)
71. [How to Use MLflow for Experiment Tracking](https://oneuptime.com/blog/post/2026-01-27-mlflow-experiment-tracking/view)
72. [DSS 12 Release notes — Dataiku DSS 14 documentation](https://doc.dataiku.com/dss/latest/release_notes/12.html)
73. [CVAT \<\> FiftyOne: Data-Centric Machine Learning with Two Open Source Tools](https://www.cvat.ai/resources/changelog/data-centric)
74. [WebGPU is now supported in major browsers](https://web.dev/blog/webgpu-supported-major-browsers)
75. [Databricks Free Edition limitations](https://docs.databricks.com/aws/en/getting-started/free-edition-limitations)
76. [Train Test Samples Mix — Deepchecks 8fd0895 documentation](https://docs.deepchecks.com/0.6/checks_gallery/tabular/methodology/plot_train_test_samples_mix.html)
77. [Quickstart - Train-Test Validation Suite — Deepchecks Documentation](https://docs.deepchecks.com/stable/user-guide/tabular/auto_quickstarts/plot_quick_train_test_validation.html)
78. [Change Log — Version 314.1.0.dev0](https://pyodide.org/en/latest/project/changelog.html)
79. [Design doc: DuckDB's database in OPFS, measured, and what it changes for phase 4b by ferrucci-franco · Pull Request #214 · ferrucci-franco/timeseries-explorer](https://github.com/ferrucci-franco/timeseries-explorer/pull/214)
80. [Embedding External Binaries](https://v2.tauri.app/develop/sidecar/)
