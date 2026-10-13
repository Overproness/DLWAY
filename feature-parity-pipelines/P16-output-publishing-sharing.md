# P16 — Output, Publishing, Sharing & Embedding

**Goal:** everything that happens after the analysis: writing data out, publishing reports, distributing them, embedding, and exposing APIs.
**Input:** clean/model/scored tables (P03–P10) and dashboards (P13).

---

## Stage A — Data writers

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P16.S001 ★ | CSV writer | all | delimiter, quote mode, line ending, encoding (UTF-8 with/without BOM), header, null representation, decimal separator, date format, append vs overwrite vs fail-if-exists | Excel opens UTF-8-BOM file with `Élodie` intact |
| P16.S002 ★ | Excel writer | [KN][AX][TP][PBI export] | sheet name, start cell, append sheet, overwrite sheet, template file, auto-size columns, freeze header, autofilter, formulas preserved in template | |
| P16.S003 | Excel cell-level writer / formatting (KNIME Excel Cell Formatter, Alteryx Render) | [KN][AX] | write into a branded template | |
| P16.S004 ★ | Parquet / Avro / ORC / JSON / NDJSON / XML / Arrow writers | [KN][AX][TP] | partitioned by column (`year=2024/month=01/`) | |
| P16.S005 ★ | Database writer | [KN DB Writer/Insert/Update/Delete/Merge][AX Output][TP output to DB] | create table, append, truncate & insert, upsert/merge on key, batch size, transaction, write schema with types | upsert idempotent on rerun |
| P16.S006 | Bulk loaders (Snowflake COPY, BigQuery load, Redshift COPY) | [KN][AX] | | |
| P16.S007 | Hyper extract writer / publish data source | [TP][KN Tableau Writer][AX Publish to Tableau] | | |
| P16.S008 | Push to Power BI dataset / OneLake / Lakehouse tables | [KN][AX][Fabric] | | |
| P16.S009 | Cloud storage writers (S3, ADLS, GCS, SharePoint) | [KN][AX][PBI dataflow] | | |
| P16.S010 | Write-back from report (users edit values in a dashboard → DB) | [PBI translytical task flows / Power Apps visual][TB Tableau Table extension] | user updates a target → written to `targets` table | |
| P16.S011 | Model writers (PMML/ONNX/pickle) | [KN][AX] | P10 | |
| P16.S012 | Image / chart file writer (PNG/SVG/PDF) | [KN][AX] | | |
| P16.S013 | Email with attachments | [KN Send Email][AX Email][Power Automate] | | |
| P16.S014 | Dynamic output file names from field values (one file per region) | [KN][AX "take file name from field"][TP] | 4 regional files + Unknown | |
| P16.S015 | Write SCD2 / incremental append with watermark | [KN][AX][Fabric] | | |

## Stage B — Reports & document generation

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P16.S030 ★ | Export dashboard to PDF (current view / all pages / with filters applied / hidden pages excluded) | [PBI][TB][XL] | |
| P16.S031 ★ | Export to PowerPoint (live/linked or static image per page) | [PBI][TB] | |
| P16.S032 ★ | Export to image (PNG) / crosstab to Excel / data to CSV | [TB][PBI] | |
| P16.S033 ★ | Export underlying / summarized data from visual with limits (150k / 30k rows) | [PBI][TB] | |
| P16.S034 | Paginated (pixel-perfect) reports: header/footer, page numbers, groups with page breaks, parameters, subreports, Report Builder | [PBI paginated][AX Reporting tools][KN BIRT/Docx] | 1 page per region invoice-style |
| P16.S035 | Print layout / print to PDF of workbook | [XL][TB] | |
| P16.S036 | Word/PowerPoint generation from templates with placeholders | [KN][AX] | |
| P16.S037 | Analyze in Excel (connect pivot to published model) | [PBI] | |
| P16.S038 | Live PowerPoint embed (live interactive report in slides) | [PBI] | |

## Stage C — Publishing & content management

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P16.S050 ★ | Publish report/workbook to server/cloud workspace/project | [PBI Service][TB Server/Cloud][KN Hub][AX Gallery] | |
| P16.S051 ★ | Workspaces / projects / folders with roles (Admin, Member, Contributor, Viewer; Creator/Explorer/Viewer) | [PBI][TB] | P17 |
| P16.S052 ★ | Apps / audiences (package content for consumers) | [PBI apps][TB collections] | |
| P16.S053 | Embed credentials vs prompt user | [TB][PBI] | |
| P16.S054 ★ | Scheduled data refresh for published content | [PBI][TB][KN][AX] | P18 |
| P16.S055 | Deployment pipelines (Dev → Test → Prod) with rules (swap data source per stage) & compare | [PBI][TB (via CMT)][KN Hub spaces] | |
| P16.S056 | Content endorsement (promoted, certified) | [PBI][TB certified] | P17 |
| P16.S057 | Favourites, recents, search, collections, tags | [PBI][TB] | |
| P16.S058 | Usage metrics per report (views, viewers, load time) | [PBI][TB admin views] | |
| P16.S059 | Templates / template apps | [PBI][TB accelerators] | |
| P16.S060 | Shared dashboards (pinned tiles from multiple reports, Q&A tile) | [PBI dashboards] | |
| P16.S061 | Metrics / scorecards / goals with check-ins and status rules | [PBI metrics][TB Pulse metrics] | |
| P16.S062 | Mobile apps (offline, annotate & share, push notifications) | [PBI][TB] | |
| P16.S063 | Teams/Slack/SharePoint integration (tabs, link unfurl, share chart in chat) | [PBI][TB] | |

## Stage D — Distribution

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P16.S080 ★ | Share link (people in org / specific people / anyone with link) with permission options (reshare, build) | [PBI][TB][GS][XL] | |
| P16.S081 ★ | Subscriptions (email snapshot on schedule or after refresh; with current filters; attachment PDF/PPT/PNG; to others) | [PBI][TB] | |
| P16.S082 ★ | Data-driven alerts (threshold on KPI/card/gauge; frequency) | [PBI][TB] | alert when daily sales < X |
| P16.S083 | Dynamic per-recipient subscriptions (filters by recipient field) | [PBI dynamic subscriptions][TB (via API)] | East manager receives East-only PDF |
| P16.S084 | Burst distribution (one report per region via loop) | [KN][AX][PBI paginated dynamic] | |
| P16.S085 | Comments with @mentions on reports | [PBI][TB] | P17 |
| P16.S086 | Publish to web (public, anonymous) with admin control | [PBI][TB Public] | |

## Stage E — Embedding & APIs

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P16.S100 ★ | Secure embed in internal portal (SSO, iframe) | [PBI embed for org][TB embed] | |
| P16.S101 ★ | App-owns-data / embed for customers with token generation and RLS identity | [PBI Embedded][TB Embedded / connected apps JWT] | customer A sees only A's rows |
| P16.S102 | JavaScript embedding API: set filters, listen to events (selection, page change), export, bookmarks | [PBI JS SDK][TB Embedding API v3] | parent page filters embedded viz |
| P16.S103 | Web components / React components for embedding | [TB `<tableau-viz>`][PBI React] | |
| P16.S104 | REST APIs for content management, refresh trigger, export-to-file, user management | [PBI REST][TB REST][KN Hub REST][AX Gallery API] | |
| P16.S105 | Query API over semantic model (XMLA / DAX execute queries / VizQL Data Service / Looker API / semantic layer SQL) | [PBI][TB][LK] | external app reads `[Sales]` by region = GOLD-04 |
| P16.S106 | Workflow as REST endpoint with JSON input/output | [KN][AX] | P15.S127 |
| P16.S107 | Webhooks on events (refresh complete, content published) | [TB][PBI (via Power Automate)] | |
| P16.S108 | White-labelling / custom theming of embedded experience | [PBI][TB] | |
