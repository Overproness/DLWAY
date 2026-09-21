# Updates Required — `DLWAY_FYP_Proposal_Document.docx`

This file is **not** a replacement document. It is a change list against the existing Word document. Apply each item directly to the `.docx`; section/table/heading names below match the current document exactly so each item can be located and edited in place. Paste-ready replacement text is given in full where the change is substantial (the Literature Review addition); everything else is a targeted instruction.

Companion reference material produced alongside this file: [`../../about.md`](../../about.md) (Web Studio, ground truth), [`../../../DLWAY-IDE/about.md`](../../../DLWAY-IDE/about.md) (Desktop IDE, ground truth), [`../backlog.md`](../backlog.md), [`../sprint.md`](../sprint.md).

---

## 0. What is fundamentally wrong with this document (root cause)

The document was written from a generic "two-product FYP" prompt, before either repository was actually inspected. Three concrete symptoms:

1. **It describes a runtime that isn't real.** Every mention of Desktop's app shell says "Electron" (Abstract, Objectives, Scope, System Overview §3.1, Architecture Diagram §3.2, Technical Stack Table 3.1, Risk Table 6.3, and slide 11 of the deck). The actual `DLWAY-IDE` repository is a **Tauri 2** app — Rust backend, native OS WebView, no Node.js/Chromium runtime bundled. This isn't a wording nitpick: the risk table's "Electron packaging/installer size" risk, the "Node.js backend" claim, and the installer-size assumptions in the budget are all built on the wrong technology.
2. **It describes Desktop as unbuilt.** Table 6.1 has Desktop starting at "Electron shell scaffold; local Python/Conda environment detection" in Month 1. In reality, `DLWAY-IDE` already has a working Monaco editor, a real PTY-backed terminal, a full LSP client/host, an extensions marketplace (open-vsx.org), a source-control view with a git graph, and a single-machine PyTorch training studio with 30+ backend commands (hyperparameter search, LR-finder, gradient checking, benchmarking). Presenting this as a from-scratch Month-1 deliverable both undersells real, demoable progress and sets up a false "12-sprint from zero" narrative that a committee can check against the repo.
3. **It doesn't know what it doesn't have.** The document confidently claims a "Conda/venv subprocess bridge" and a "package-manager UI" for Desktop. Neither exists — Desktop's Python handling today is a bare `resolve_python()` PATH lookup, nothing more. Conversely, the document has no idea Desktop *also* already ships a working AI copilot and a full extension system. Neither the achievements nor the actual gaps line up with what's written, because nobody checked the code before writing the document.

**Fix, in order:** (1) global find-and-replace Electron→Tauri (§1 below), (2) rewrite the Desktop paragraphs so they describe what exists today plus a real, scoped-down remaining-work list (§2–§3).

---

## 1. Global find-and-replace

| Find | Replace with | Occurs in |
|---|---|---|
| "Electron" (all forms: "an Electron counterpart," "Electron shell," "signed Electron installers") | "Tauri" / "a native Tauri shell (Rust + the OS's own WebView)" | Abstract ¶2, Objectives (Product 2 bullet), Scope §1.5 In Scope bullet, System Overview §3.1 (b), Architecture Diagram §3.2 paragraph + Table 3.1, Table 6.1 (Sprint 1–2 Desktop Focus), Risk Table 6.3 |
| "a Node.js application shell with direct filesystem and subprocess access" | "a Rust application shell (Tauri) with direct filesystem, subprocess, and native OS integration — already exposing hundreds of backend commands" | System Overview §3.1 |
| "Electron packaging / installer size" (risk row) | "Native dependency packaging (bundling `ripgrep`, LSP server binaries, and the local inference runtime) inside the Tauri installer" | Table 6.3 |

## 2. Section 3.1 (System Overview) — Product 2 paragraph

**Replace the Product 2 bullet** with:

> Product 2, Desktop IDE: a native Tauri (Rust + WebView) application that already implements the Core IDE experience — a Monaco editor, a real PTY-backed terminal, LSP-powered code intelligence, `ripgrep` project search, source control with a git graph, and an extensions marketplace (open-vsx.org) — plus a working, single-machine PyTorch training studio (run management, live metrics, hyperparameter search, an LR-finder, gradient checking, and benchmarking) and a local/cloud AI copilot. What Desktop does not yet have, and what this FYP commits to building, is: (a) a visual drag-drop model builder matching the Web Studio's, so both products share the same model-authoring experience; (b) a BI/analytics shelf matching the Web Studio's; (c) native Kaggle/Hugging Face hub browsing; (d) real Python-version and library/environment management (today limited to a bare PATH lookup); (e) real-time collaboration; (f) distributed/multi-machine training; and (g) a headless, terminal-based (TUI) mode of the IDE for GUI-less/remote use.

This replaces the old framing ("Electron counterpart... removes the browser sandbox's structural ceilings") with an accurate one: Desktop's *native compute and IDE core* are already ahead of what the document claims, while its *feature parity with Web's ML/BI/hub tooling* — the part the old document implied was closer to done — is the actual remaining work.

## 3. Table 3.1 (Technical Stack)

| Row | Current text | Replace with |
|---|---|---|
| UI / Presentation, Desktop column | "Same React/Monaco stack, rendered inside Electron" | "Same Monaco-based editor stack, rendered inside a Tauri WebView (not Electron — no bundled Chromium/Node runtime)" |
| Code execution, Desktop column | "Native Python via Conda/venv subprocess bridge" | "Native Python via PATH-detected interpreter today; Conda/venv/pyenv switching and a package-manager UI are FYP-I backlog items, not yet built (see `docs/backlog.md` Epic E9)" |
| ML training, Desktop column | "Native PyTorch / TensorFlow, CUDA acceleration" | "Native PyTorch, CUDA acceleration, single-machine (already working: run management, HPO, LR-finder, gradient checks, benchmarking). Distributed/multi-machine training is a separate FYP-I backlog item (Epic E11)" |
| Packaging / distribution, Desktop column | "Signed Electron installers (Windows, macOS, Linux)" | "Signed Tauri installers (Windows, macOS, Linux) — smaller than an Electron build since no bundled browser runtime ships" |

## 4. Architecture Diagram (Figure 3.1, §3.2) — text/diagram to update

Wherever the ASCII/final diagram shows `Electron shell + FS` under Desktop Runtime, replace with `Tauri (Rust) + FS`. Add one box explicitly labeled **Desktop Native Bridge (existing)**: Monaco + terminal + LSP + extension host, feeding into the ML Training box — this makes clear in the diagram itself that the IDE layer is already built, and only the ML/BI/hub *parity* layer is new work.

## 5. Objectives (§1.3) — add missing bullets

The objectives list only covers the parity items already known when the document was drafted. Add:

- Implement research-paper/dataset upload that automatically trains a fixed battery of baseline models and generates comparison charts and result tables, cutting the time from "found a dataset" to "have a baseline to beat" (Web Studio, primary; backlog Epic E13).
- Implement Python-version detection and switching plus a pip/conda package-manager UI, **Desktop-only**, since the browser has no real filesystem or interpreter to manage (backlog Epic E9).
- Implement real-time collaboration, **Desktop-only** (backlog Epic E10).
- Implement distributed/multi-machine training, **Desktop-only** (backlog Epic E11).
- Ship a headless, terminal-based (TUI) mode of the Desktop IDE for GUI-less and remote/SSH use (backlog Epic E12).

## 6. Scope and Limitations (§1.5)

- **In Scope**: add "A headless, terminal-based IDE mode, sharing the Desktop IDE's backend, for remote/GUI-less use."
- **Out of Scope**: the existing "no real-time, multi-user collaboration" bullet is now **stale** — collaboration has since been decided as a committed Desktop-only objective (see §5 above). Either move it into scope with a target sprint, or explicitly rephrase it as "collaboration ships Desktop-only; Web Studio remains single-user for FYP-II" so the two documents don't contradict each other.

## 7. Narrative fix — "both products, built together," consistently

The Abstract and §1.1 Background already state both products are "built together," which is correct and should stay. The place this narrative breaks is the **Timeline** (§6.1) and the **Sprint Plan table**: Sprint 1–2's Desktop column ("Electron shell scaffold; local Python/Conda environment detection") reads as Desktop starting from zero while Web is already mature — which, combined with fix #2 above, is no longer true. Rewrite the Sprint Plan's Desktop column for Sprints 1–4 to reflect real remaining work (visual model builder, BI shelf, hub browsing, env/package manager) rather than IDE-shell bring-up. See `docs/sprint.md` and `docs/backlog.md` for the actual, currently-tracked breakdown to draw from — reference both explicitly in §6.1 ("the sprint-level goals below are the FYP-II-committed baseline agreed at proposal defense; `docs/sprint.md` and `docs/backlog.md` are the live, continuously updated versions of this plan").

## 8. Milestones / Product Backlog (Table 6.2)

Add four new epic rows (already tracked in `docs/backlog.md`, do not re-derive — copy from there):

| Epic | Name | Product(s) | Description |
|---|---|---|---|
| E9 | Python Version & Library/Environment Management | Desktop only | Interpreter detection/switching (conda/venv/pyenv) + pip/conda package-manager UI |
| E10 | Real-Time Collaboration | Desktop only | CRDT-based shared editing/presence |
| E11 | Distributed / Multi-Machine Training | Desktop only | `torch.distributed`-based multi-GPU/multi-node training |
| E12 | Headless Terminal-Based IDE | Desktop only | No-GUI edit/terminal/LSP session for remote/SSH use |
| E13 | Research-Paper Upload → Automated Baseline Generation | Web, primary | Auto-run baseline models on an uploaded paper/dataset and generate comparison charts + tables |

## 9. Risk Table (6.3)

Add one row:

| Risk | Mitigation |
|---|---|
| Desktop has no incremental commit history prior to this FYP (imported as one snapshot) | Track all *new* Desktop work under the same sprint cadence as Web from Sprint 7 onward (`docs/sprint.md`), so FYP-II Desktop progress is demonstrably incremental even though its starting snapshot wasn't |

## 10. Literature Review (§2) — full rewrite of the weakest section

**Problem with the current version:** it reviews twelve consumer/prosumer tools across four categories (notebooks, low-code ETL, orchestration, BI) but never engages with the enterprise data/AI platforms (Databricks, Snowflake, AWS SageMaker, Google Vertex AI, Azure ML, Teradata, Palantir Foundry) that are the closest real competitors to DLWΛY's "everything in one workspace" pitch — they get one aside-sentence in the Gap Analysis instead of a proper review. For a Data Science FYP evaluated partly on Literature Review depth (rubric R4), this is the section most likely to lose marks. The prose-paragraph-then-bullet-list format per category is also repetitive; keep it (don't invent a new structure that then has to be re-applied to all four existing categories under time pressure) but tighten it as shown below.

**Action:** insert a fifth category after the existing Category 4 (Enterprise BI and Analytics Dashboards) and before "Baseline Methods." Paste-ready text:

> #### Category 5: Enterprise Data & AI/ML Cloud Platforms
>
> Representative tools: Databricks (Lakehouse Platform), Snowflake (Snowpark/Cortex), AWS SageMaker, Google Vertex AI, Microsoft Azure Machine Learning / Fabric, Teradata VantageCloud, Palantir Foundry.
>
> Unlike the code-first, low-code, orchestration, and BI categories above — each purpose-built for one lifecycle stage — this category is the closest thing the market has to DLWΛY's "all lifecycle stages in one workspace" ambition, and is the comparison a reviewer familiar with the current data-platform market will expect to see. All seven are cloud-hosted or cloud-first, and none is air-gapped or free at any meaningful scale.
>
> Databricks combines a Spark-based lakehouse, managed notebooks, MLflow experiment tracking, and, increasingly, a BI layer (Databricks SQL) in one workspace. It bills by Databricks Unit (DBU), roughly $0.07–$0.70+ per DBU depending on workload and edition, on top of the underlying cloud compute bill; independent FinOps analyses put total cost at 2–3× the DBU charge alone [21], [22]. Snowflake, historically a cloud data warehouse, now ships Snowpark (in-warehouse Python/ML execution) and Cortex (managed LLM/AI functions), priced per compute credit — $2/credit (Standard), $3/credit (Enterprise), $4/credit (Business Critical) plus $23/TB/month storage — with typical bills from ~$250/month for a small team to $14,000+/month at enterprise scale [23], [24]. AWS SageMaker bills notebook, training, and hosting per instance-hour, from $0.05/hour for a small CPU notebook to $28+/hour for large GPU instances, with a free tier limited to 250 notebook-hours and 50 training-hours in a user's first two months [25]. Google Vertex AI prices training per node-hour from $0.49, with GPU-attached nodes from about $0.35/hour (T4) to $12.24/hour (H100) [26]. Microsoft's equivalent spans Azure Machine Learning (compute instances from $0.10/hour; GPU instances $0.90–$2.07+/hour) [27] and, at larger scale, Microsoft Fabric capacity pricing starting near $263/month (already cited under Power BI, Category 4) [17]. Teradata VantageCloud is priced as a managed platform rather than by the hour: Lake plans start at $4,800/month and Enterprise plans at $9,000/month [28]. Palantir Foundry publishes no pricing at all — it is sold on a custom enterprise/government quote, consistent with its defense- and intelligence-sector customer base [29].
>
> **Strengths:** the only category that genuinely spans multiple lifecycle stages (storage, ETL, ML training, and increasingly BI) inside one product; mature governance, lineage, and access-control features; deep integration with each vendor's own cloud ecosystem.
> **Limitations:** every product here is cloud-first — none offers a meaningful free, production-capable, or air-gapped tier — which reproduces the two structural constraints from Section 1.1 (dynamic/metered compute, data leaving the local machine) at enterprise pricing rather than solving them. None ships a visual, drag-drop model-building canvas comparable to DLWΛY's or RapidMiner's; ML work across all seven remains notebook/code-first.
>
> This is also where DLWΛY's positioning is clearest: DLWΛY does not compete with Databricks or Foundry on governance or scale, but it closes the same "one workspace instead of five" gap at zero cost and with data kept local by default.

**Update Table 2.1** (Baseline Tools Selected for Comparison) — add a row:

| Category | Baseline Tool Selected | Reason for Selection |
|---|---|---|
| Enterprise data/AI platforms | Databricks | Closest existing product to DLWΛY's multi-stage ambition; clearest published per-unit (DBU) pricing among the enterprise platforms |

**Update Table 2.2** (Comprehensive Baseline Matrix) — add a "Databricks" column between Tableau/Power BI and DLWΛY:

| Capability | Jupyter/Colab | RapidMiner | n8n | Tableau/Power BI | Databricks | DLWΛY (Web + Desktop) |
|---|---|---|---|---|---|---|
| Visual drag-drop ML canvas | ✗ | ✓ | ✗ | ✗ | ✗ | ✓ (dual-view graph) |
| Automated pipeline orchestration | ✗ | Partial | ✓ | ✗ | ✓ (Workflows/Jobs) | ✓ (local scheduled runs) |
| Native code editor (Python/JS) | ✓ | ✗ | Partial | ✗ | ✓ (Notebooks) | ✓ (Monaco editor) |
| BI drag-drop analytics shelf | ✗ | ✗ | ✗ | ✓ | Partial (Databricks SQL) | ✓ (PrepFlow / BI shelf) |
| Dataset/model hub search (Kaggle, HF) | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ (native hub integration) |
| 100% air-gapped / zero-cloud privacy | ✗ | Partial | ✓ (self-hosted) | ✗ | ✗ | ✓ (100% local by default) |
| Zero-install web access | ✓ (Colab) | ✗ | Partial | Partial | ✓ | ✓ (Web Studio) |
| Uncapped local CUDA execution | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ (Desktop IDE) |

**Update the Gap Analysis paragraph** (§2.4): the sentence "The closest points of comparison are large commercial data platforms such as Databricks and Palantir Foundry... but both are cloud-first (or enterprise-only)..." should now read "...as reviewed in Category 5..." instead of introducing Databricks/Foundry for the first time at that point.

**Update References** — append after [20]:

> [21] Databricks Inc., "Pricing," Databricks. [Online]. Available: https://www.databricks.com/product/pricing. [Accessed: 18-Sep-2026].
> [22] CloudZero, "How Databricks Pricing Works: A 2026 Cost Breakdown," CloudZero Blog. [Online]. Available: https://www.cloudzero.com/blog/databricks-pricing/. [Accessed: 18-Sep-2026].
> [23] Snowflake Inc., "Service Consumption Table," Snowflake. [Online]. Available: https://www.snowflake.com/legal-files/CreditConsumptionTable.pdf. [Accessed: 18-Sep-2026].
> [24] CloudZero, "Snowflake Pricing In 2026: Your Usage And Cost Guide," CloudZero Blog. [Online]. Available: https://www.cloudzero.com/blog/snowflake-pricing/. [Accessed: 18-Sep-2026].
> [25] Amazon Web Services, Inc., "Amazon SageMaker Pricing," AWS. [Online]. Available: https://aws.amazon.com/sagemaker/pricing/. [Accessed: 18-Sep-2026].
> [26] Google LLC, "Vertex AI Pricing," Google Cloud. [Online]. Available: https://cloud.google.com/vertex-ai/pricing. [Accessed: 18-Sep-2026].
> [27] Microsoft Corporation, "Pricing – Azure Machine Learning," Microsoft Azure. [Online]. Available: https://azure.microsoft.com/en-us/pricing/details/machine-learning/. [Accessed: 18-Sep-2026].
> [28] Teradata Corporation, "VantageCloud: Flexible Pricing Packages," Teradata. [Online]. Available: https://www.teradata.com/Cloud/Consumption-Pricing. [Accessed: 18-Sep-2026].
> [29] Palantir Technologies Inc., "Foundry," Palantir. [Online]. Available: https://www.palantir.com/platforms/foundry/. [Accessed: 18-Sep-2026].

Since References are Word bibliography fields, add these as new citation sources and run Update Field afterward, as the existing note under References already instructs.

## 11. Agile process references

Section 6's opening paragraph already states the project "follows an Agile (Scrum-style) approach" — keep this, but add one sentence: "The live backlog and current sprint status are maintained in `docs/backlog.md` and `docs/sprint.md` respectively, and reflect real repository state rather than the FYP-II baseline plan committed here."