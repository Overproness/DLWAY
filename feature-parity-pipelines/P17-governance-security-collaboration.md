# P17 — Governance, Security & Collaboration

**Goal:** enterprise trust features: who can see what, where data came from, what is certified, how changes are reviewed, and how people collaborate.
**Input:** the model (P07), workflows (P15), published content (P16), `security.csv`.

---

## Stage A — Authentication & identity

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P17.S001 ★ | SSO (SAML, OIDC, Entra ID/Azure AD, Okta) | [PBI][TB][KN Hub][AX Server] | |
| P17.S002 ★ | Users, groups, group sync (SCIM / AD) | all server products | |
| P17.S003 | Service principals / bot accounts / personal access tokens | [PBI][TB][KN] | |
| P17.S004 | MFA, conditional access, IP allow-lists | [PBI][TB Cloud] | |
| P17.S005 | Guest / external users (B2B) | [PBI][TB] | |
| P17.S006 | Multi-tenancy / sites | [TB sites][PBI tenants/capacities] | |

## Stage B — Authorization: content permissions

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P17.S020 ★ | Role-based workspace/project permissions | [PBI][TB][KN][AX] | |
| P17.S021 ★ | Item-level permissions (view, edit, share, download, web edit, build/reuse model) | [PBI][TB capabilities] | |
| P17.S022 | Permission inheritance & locked project permissions | [TB] | |
| P17.S023 | Effective-permission viewer ("who can see this and why") | [TB][PBI] | |
| P17.S024 | Download/export restrictions per item | [PBI][TB] | |

## Stage C — Data security

| Step | Feature | Tools | Config | Expected on Mini |
|---|---|---|---|---|
| P17.S040 ★ | Static RLS role | [PBI/PP roles][TB user filter][LK access_filter][QK section access] | role `East` = `customers[region] = "East"` | Sales = 3900, Orders = 5 |
| P17.S041 ★ | Dynamic RLS via security table + `USERPRINCIPALNAME()` / `USERNAME()` / `ISMEMBEROF()` | [PBI][TB][LK] | `security.csv` mapping; `*` = all | `west.manager@…` sees 640 (2 orders); `ceo@…` sees 6315 |
| P17.S042 ★ | RLS on orphan facts | — | what does `east.manager` see for `O1010` (`C009`, unknown region)? Must be **hidden** | East total stays 3900 |
| P17.S043 | Hierarchical RLS (manager sees reports' data via PATHCONTAINS) | [PBI] | `E2` (VP Sales) sees East+West+Asia | 3900+640+1500 = 6040 |
| P17.S044 | "View as role" / "View as user" testing | [PBI][TB (user filter preview)] | | |
| P17.S045 | Object-level security (hide table/column) | [PBI OLS][TB (via data source permissions)] | `Cost`, `Profit` hidden for `Sales` role; visuals using them show error/blank | |
| P17.S046 | Column masking / dynamic data masking | [DB-side][Fabric] | email masked `a***@x.com` | |
| P17.S047 | Data policies on virtual connections | [TB Data Management] | | |
| P17.S048 | RLS in DirectQuery passed to source (single sign-on to DB) | [PBI SSO DQ][TB] | | |
| P17.S049 | Sensitivity labels (MIP) inherited down to exports | [PBI][XL] | exported Excel carries "Confidential" label | |
| P17.S050 | Encryption at rest / BYOK, data residency | [PBI][TB Cloud] | | |
| P17.S051 | PII detection & classification of columns | [Purview][KN][AX] | `email`, `birth_date` flagged PII | |

## Stage D — Lineage, catalog & metadata

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P17.S060 ★ | End-to-end lineage graph (source → dataflow → model → report → dashboard → app) | [PBI lineage view][TB Catalog][KN workflow][Purview] | click `[Sales]` → see `orders.qty`, `orders.unit_price`, `orders.discount` |
| P17.S061 ★ | Column-level lineage & impact analysis ("what breaks if I drop `discount`?") | [TB Catalog][PBI impact analysis] | lists measures, visuals, reports, owners |
| P17.S062 | Data catalog: search, descriptions, owners, tags, glossary terms | [TB Catalog][Purview][KN Hub] | |
| P17.S063 | Data quality warnings on assets (stale, deprecated, sensitive, under maintenance) | [TB data quality warnings] | warning banner shows on dashboards using the source |
| P17.S064 | Certification / endorsement workflow | [PBI][TB] | |
| P17.S065 | Freshness metadata ("data as of …") shown on report | [PBI][TB] | |
| P17.S066 | Metadata API / scanner API | [TB Metadata API (GraphQL)][PBI Scanner API] | |

## Stage E — Audit & compliance

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P17.S080 ★ | Activity / audit log (view, export, share, edit, refresh, permission change) | [PBI activity log][TB admin insights][KN Hub audit] | export of East data by `east.manager` logged |
| P17.S081 | Admin portal: tenant settings, feature switches, capacity management | [PBI admin][TB server admin] | |
| P17.S082 | Usage analytics / adoption dashboards | [PBI][TB Admin Insights] | |
| P17.S083 | Data retention & deletion (GDPR right to erasure) | all | |
| P17.S084 | Workflow run provenance (input hashes, versions, parameters per run) | [KN][AX] | rerun reproduces outputs bit-for-bit |

## Stage F — Versioning & change management

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P17.S100 ★ | Version history with restore | [PBI][TB revision history][KN Hub][XL][GS] | restore yesterday's version |
| P17.S101 ★ | Git integration (text-based project formats) | [PBI PBIP/TMDL + Fabric Git][TB (XML .twb)][LK][KN Hub (versions)] | measure change visible as a diff line |
| P17.S102 | Branching / merge for semantic models & reports | [Fabric Git][LK dev mode] | |
| P17.S103 | Compare two versions of a workflow / report | [KN][TB] | |
| P17.S104 | Promotion with approval gates | [PBI deployment pipelines][KN Hub][AX] | |
| P17.S105 | Developer mode / sandbox | [LK][PBI] | |
| P17.S106 | Automated tests on models (BPA rules, DAX unit tests, data tests) | [Tabular Editor][dbt][custom] | GOLD tests run in CI |

## Stage G — Collaboration

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P17.S120 ★ | Comments on reports/visuals with @mentions and threads | [PBI][TB][XL][GS] | |
| P17.S121 ★ | Real-time co-authoring | [XL][GS][PBI web authoring (limited)] | |
| P17.S122 | Annotations on charts saved per user/shared | [TB][PBI mobile] | |
| P17.S123 | Workflow sharing via hub / gallery, with ratings and descriptions | [KN Hub][AX Gallery] | |
| P17.S124 | Request access flow | [PBI][TB] | |
| P17.S125 | Notifications center | [PBI][TB] | |
| P17.S126 | Presence indicators | [XL][GS] | |
