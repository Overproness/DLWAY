# P19 — AI-Assisted Analytics

**Goal:** match the "augmented analytics" layer: Power BI Q&A / Copilot / Smart Narrative / Key Influencers / Decomposition Tree / Anomaly Detection / Quick Insights, Tableau Ask Data / Explain Data / Pulse / Tableau Agent (Einstein Copilot), Excel Analyze Data (Ideas) / Copilot in Excel / `COPILOT()` function, KNIME AI Assistant (K-AI) & AI extension, Alteryx AiDIN / Magic Documents.
**Input:** GlobalMart model (P07) with synonyms (P07.S101).

All AI features must be (1) grounded in the model's actual numbers, (2) show the query/calculation they generated, (3) respect RLS/OLS, and (4) be deterministic for evaluation when temperature is 0.

---

## Stage A — Natural-language query

| Step | Feature | Tools | Prompt (Mini) | Expected |
|---|---|---|---|---|
| P19.S001 ★ | NL question → visual | [PBI Q&A][TB Ask Data/Pulse][XL Analyze Data][QK Insight Advisor] | "total sales by region" | bar chart = GOLD-04 |
| P19.S002 ★ | Synonyms & linguistic schema | [PBI] | "revenue by client segment" | maps revenue→Sales, client→Customer |
| P19.S003 | Suggested questions | [PBI][TB] | | |
| P19.S004 | Time understanding | all | "sales last quarter" with today = 2024-07-15 | Q2 2024 = 1845 |
| P19.S005 | Superlatives / top-N | all | "top 3 customers by sales" | C004, C001, C003 |
| P19.S006 | Comparisons | all | "compare Express vs Standard average sales" | 207.00 vs 754.29 |
| P19.S007 | Teach Q&A (define unknown terms) | [PBI] | "big orders" = qty > 20 | 1 order |
| P19.S008 | Show generated query (DAX/SQL/VizQL) | all | | |
| P19.S009 | NL → calculation / measure authoring | [PBI Copilot DAX][TB Agent calc][XL Copilot formulas][KN K-AI] | "create a measure for margin percentage" | `DIVIDE([Profit],[Sales])` → 34.28% |
| P19.S010 | NL → data-prep steps | [PBI Copilot in dataflows][TB Agent in Prep][KN K-AI build workflow][AX] | "remove duplicate customers and title-case names" | GOLD-01 |
| P19.S011 | NL → whole report page | [PBI Copilot][TB Agent] | "create a sales overview page" | page with KPIs + trend + breakdowns |

## Stage B — Automated insights

| Step | Feature | Tools | Expected on Mini / Full |
|---|---|---|---|
| P19.S020 ★ | Explain a data point (why is this value high/low?) | [TB Explain Data][PBI Analyze → Explain the increase/decrease] | "Why is March high?" → driven by O1005 (Laptop, C004) — single-order outlier highlighted |
| P19.S021 ★ | Key influencers (what drives a metric up/down; segments) | [PBI Key Influencers] | Full: churn driven by recency & complaints (matches generator ground truth) |
| P19.S022 ★ | Decomposition tree with AI splits ("high value", "low value") | [PBI] | Sales → AI split picks Category (Technology) first |
| P19.S023 ★ | Anomaly detection on time series with explanations | [PBI line chart anomalies][TB Pulse][KN] | Full: 2022-07 dip (D30) flagged |
| P19.S024 | Smart narrative / auto-generated text summary that updates with filters | [PBI Smart Narrative][TB Data Stories][XL Copilot] | text mentions "East contributed 61.8% of sales" |
| P19.S025 | Quick insights / Ideas (scan dataset for outliers, correlations, trends, majority) | [PBI Quick Insights][XL Analyze Data] | finds "Technology = 78% of sales" |
| P19.S026 | Metric digests / proactive insights pushed to users | [TB Pulse][PBI metrics] | weekly email summary |
| P19.S027 | Forecast explanation in natural language | [TB][PBI Copilot] | |
| P19.S028 | Clustering / segmentation suggestions | [TB][PBI] | P10 |

## Stage C — Generative assistance in authoring

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P19.S040 | Explain this formula / DAX / M / workflow | [PBI Copilot][XL Copilot][KN K-AI][AX] | plain-language explanation of LOD |
| P19.S041 | Fix formula error suggestions | [XL][PBI] | |
| P19.S042 | Generate descriptions for measures/columns (model documentation) | [PBI Copilot][TB Catalog AI] | |
| P19.S043 | Suggest synonyms for Q&A | [PBI] | |
| P19.S044 | Generate code in script nodes (Python/R) | [KN K-AI][PBI][AX] | |
| P19.S045 | Generate chart from description / restyle | [PBI][TB][XL] | |
| P19.S046 | AI functions in formulas (`COPILOT()` in Excel, `AI.*` in Fabric, LLM prompt node in KNIME) over table rows | [XL][Fabric][KN][AX] | classify survey comments → sentiment column |
| P19.S047 | Chat with your data (multi-turn, remembers context) | [PBI Copilot][TB Agent][KN][AX] | follow-up "now only for East" re-filters |

## Stage D — AI governance

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P19.S060 ★ | AI respects RLS/OLS | all | `east.manager` asks "total sales" → 3900, not 6315 |
| P19.S061 | Admin on/off switches per tenant/workspace | [PBI][TB] | |
| P19.S062 | Data never leaves boundary / model choice (bring-your-own model) | [KN AI ext][AX] | |
| P19.S063 | Prompt/response audit logging | all | |
| P19.S064 | Citation of numbers back to visuals/queries | all | |
| P19.S065 | Hallucination test set | — | 50 NL questions with gold answers derived from GOLD-xx; ≥ 95% exact-match |
