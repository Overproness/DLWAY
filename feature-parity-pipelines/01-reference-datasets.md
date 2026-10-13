# 01 — Reference Datasets

Three tiers: **Mini** (exact, hand-checkable), **Full** (large, generated, defects at known rates), **Side datasets** (format and specialty coverage).

---

## 1. GlobalMart Mini (golden dataset)

Store each block as a UTF-8 CSV with the given filename. Empty field = null. Do **not** trim whitespace on load — whitespace is a deliberate defect.

### 1.1 `customers.csv` (8 rows, 1 exact duplicate, 1 null tier, dirty name/email casing)

```csv
cust_id,name,segment,region,city,country,signup_date,birth_date,email,loyalty_tier
C001,Alice Brown,Consumer,East,New York,USA,2023-01-15,1985-03-02,alice@x.com,Gold
C002,  bob smith ,Corporate,West,Seattle,USA,2023-02-20,1990-07-19,BOB@Y.COM,Silver
C003,Chen Wei,Consumer,Asia,Shanghai,China,2023-03-05,1978-11-30,chen@z.cn,
C004,Diana Prince,Home Office,East,Boston,USA,2023-03-18,1992-05-25,diana@x.com,Gold
C005,Élodie Martin,Corporate,Europe,Paris,France,2023-04-01,1988-01-09,elodie@fr.fr,Bronze
C006,Farid Khan,Consumer,Asia,Karachi,Pakistan,2023-05-12,2000-12-12,farid@pk.pk,Silver
C001,Alice Brown,Consumer,East,New York,USA,2023-01-15,1985-03-02,alice@x.com,Gold
C008,Gina Lopez,Home Office,West,Denver,USA,2023-06-30,1995-09-14,gina@x.com,Bronze
```

Defects: row 7 exact duplicate of row 1 · `C002` name has leading/trailing spaces and lower case · `C002` email upper case · `C003` tier null · `C005` non-ASCII · `C008` has no orders.

### 1.2 `products.csv` (6 rows)

```csv
prod_id,product_name,category,sub_category,unit_cost,list_price
P01,Laptop Pro 14,Technology,Computers,800,1200
P02,Office Chair,Furniture,Chairs,90,150
P03,Desk Lamp,Furniture,Lighting,12,25
P04,Wireless Mouse,Technology,Accessories,8,20
P05,Notebook A5 Pack,Office Supplies,Paper,2,5
P06,Standing Desk,Furniture,Desks,250,450
```

Defects: `P06` never sold.

### 1.3 `orders.csv` (12 rows — the fact table)

```csv
order_id,order_date,ship_date,cust_id,prod_id,store_id,qty,unit_price,discount,ship_mode,status
O1001,2024-01-05,2024-01-07,C001,P01,S1,1,1200,0.00,Standard,Delivered
O1002,2024-01-17,2024-01-18,C002,P02,S2,4,150,0.10,Express,Delivered
O1003,2024-02-02,2024-02-06,C003,P04,S3,10,20,0.00,Standard,Delivered
O1004,2024-02-14,2024-02-15,C001,P03,S1,2,25,0.00,Express,Delivered
O1005,2024-03-03,2024-03-08,C004,P01,S1,2,1200,0.05,Standard,Returned
O1006,2024-03-21,,C005,P05,S4,50,5,0.20,Standard,Cancelled
O1007,2024-04-09,2024-04-11,C006,P02,S3,1,150,0.00,Standard,Delivered
O1008,2024-04-30,2024-05-02,C002,P04,S2,5,20,0.00,Express,Delivered
O1009,2024-05-15,2024-05-20,C003,P01,S3,1,1150,0.00,Standard,Delivered
O1010,2024-05-28,2024-05-29,C009,P03,S2,3,25,0.00,Express,Delivered
O1011,2024-06-10,2024-06-12,C004,P05,S1,20,5,0.00,Standard,Delivered
O1012,2024-06-25,2024-06-27,C001,P02,S1,2,150,0.10,Express,Delivered
```

Defects: `O1006` null ship_date (cancelled) · `O1010` orphan `C009` (no such customer) · `O1009` sold below list price (1150 vs 1200) · `O1005` falls on a Sunday (week-number test) · `O1005` fully returned, `O1003` partially returned.

### 1.4 `stores.csv`

```csv
store_id,store_name,city,country,sqft
S1,NYC Flagship,New York,USA,12000
S2,Seattle Hub,Seattle,USA,8000
S3,Shanghai Mall,Shanghai,China,10000
S4,Paris Rive,Paris,France,5000
S5,Berlin Popup,Berlin,Germany,2000
```

### 1.5 `returns.csv`

```csv
order_id,return_date,reason,refund_amount
O1005,2024-03-15,Defective,2280
O1003,2024-02-20,Wrong item,40
```

### 1.6 `targets.csv` (wide — must be unpivoted)

```csv
region,2024-Q1,2024-Q2
East,3000,2000
West,600,300
Asia,1500,1000
Europe,300,200
```

### 1.7 `employees.csv` (parent–child hierarchy, ragged)

```csv
emp_id,name,manager_id,title,region_responsibility
E1,Grace Hopper,,CEO,
E2,Ken Thompson,E1,VP Sales,
E3,Ada Lovelace,E1,VP Ops,
E4,Linus Torvalds,E2,Mgr East,East
E5,Margaret Hamilton,E2,Mgr West,West
E6,Tim Berners-Lee,E2,Mgr Asia,Asia
E7,Barbara Liskov,E3,Analyst,
E8,Dennis Ritchie,E4,Rep East,East
```

### 1.8 `fx_rates.csv` (irregular dates — as-of join)

```csv
rate_date,eur_usd
2024-01-01,1.10
2024-02-15,1.08
2024-04-01,1.07
2024-06-01,1.09
```

### 1.9 `security.csv` (for RLS tests)

```csv
user_email,region
east.manager@globalmart.test,East
west.manager@globalmart.test,West
asia.manager@globalmart.test,Asia
ceo@globalmart.test,*
```

### 1.10 `product_aliases.csv` (fuzzy-match tests; typos vs `products.product_name`)

```csv
alias
Ofice Chair
Laptop Pro14
Desk Lamps
Wireles Mouse
Ergonomic Footrest
```

---

## 2. GlobalMart Full (synthetic, large)

Generate with a fixed seed (`seed = 20240101`). All row counts and defect rates are exact targets so profiling results can be asserted.

### 2.1 Tables

| Table | Rows | Grain | Notes |
|---|---|---|---|
| `fact_orders` | 5,000,000 | order line | 2019-01-01 → 2024-12-31, seasonality: Nov/Dec ×1.8, weekends ×0.7 |
| `fact_returns` | ~250,000 (5%) | return | `return_date` 1–60 days after ship |
| `fact_inventory_snapshot` | 2,190 days × 500 stores × 2,000 SKUs sampled to 10M | daily snapshot | **semi-additive** (stock on hand) |
| `fact_web_sessions` | 20,000,000 | session | JSON column `event_payload` (nested) |
| `fact_budget` | 60 months × 50 regions × 30 categories | month | different grain from orders (grain-mismatch test) |
| `dim_customer` | 1,000,000 | customer | SCD Type 2 (`valid_from`, `valid_to`, `is_current`) — ~8% have history |
| `dim_product` | 20,000 | SKU | 4-level hierarchy Category › Sub-category › Brand › SKU |
| `dim_store` | 500 | store | lat/long, country, state, city, postcode, opening date |
| `dim_employee` | 5,000 | employee | ragged parent–child, max depth 7 |
| `dim_date` | 2018-01-01 → 2026-12-31 | day | must be **generated by the tool** (see P07) — not supplied |
| `dim_geo` | ~40,000 | postcode | for geocoding / filled maps |
| `ref_fx_daily` | 10 currencies × business days | day | gaps on weekends/holidays (as-of join) |
| `survey_responses` | 200,000 | response | free text `comment`, 1–5 `rating`, 12 languages |
| `support_tickets` | 500,000 | ticket | text + category label (text classification target) |
| `customer_churn_label` | 1,000,000 | customer | binary `churned` (~12% positive — imbalanced) |

### 2.2 Injected defects (exact rates — P02 must detect each)

| ID | Table.column | Defect | Rate |
|---|---|---|---|
| D01 | fact_orders.* | exact duplicate rows | 0.50% |
| D02 | fact_orders.order_id | duplicate key with different values (conflict) | 0.05% |
| D03 | fact_orders.cust_id | orphan FK (not in dim_customer) | 0.20% |
| D04 | fact_orders.qty | negative | 0.10% |
| D05 | fact_orders.qty | extreme outlier (×1000) | 0.01% |
| D06 | fact_orders.discount | > 1.0 (invalid) | 0.02% |
| D07 | fact_orders.order_date | in the future (> 2024-12-31) | 0.01% |
| D08 | fact_orders.ship_date | before order_date | 0.30% |
| D09 | fact_orders.ship_date | null (not cancelled) | 1.00% |
| D10 | fact_orders.unit_price | stored as text with currency symbol and thousands separator (`"$1,200.00"`, `"1.200,00 €"`) | 2.00% |
| D11 | fact_orders.order_date | mixed formats (`2024-01-05`, `05/01/2024`, `01/05/2024`, `5-Jan-24`, Excel serial `45296`) | 5.00% |
| D12 | dim_customer.name | leading/trailing/double internal spaces | 3.00% |
| D13 | dim_customer.name | inconsistent case | 10.00% |
| D14 | dim_customer.email | invalid format | 0.50% |
| D15 | dim_customer.phone | 7 different formats | 100% (by design) |
| D16 | dim_customer.country | variants: `USA`, `U.S.A.`, `United States`, `US`, `us` | 4.00% |
| D17 | dim_customer.city | typos (edit distance 1–2) | 1.00% |
| D18 | dim_customer.* | near-duplicate people (same person, typo in name, same email) | 0.30% |
| D19 | dim_customer.birth_date | sentinel `1900-01-01` | 0.20% |
| D20 | dim_customer.income | null | 15.00% (MAR: correlated with segment) |
| D21 | dim_product.category | trailing non-breaking space `U+00A0` | 1.00% |
| D22 | dim_product.list_price | 0 | 0.10% |
| D23 | dim_store.postcode | leading zero stripped (`02134` → `2134`) | 5.00% |
| D24 | fact_web_sessions.event_payload | malformed JSON | 0.05% |
| D25 | survey_responses.comment | HTML tags / emojis / mojibake (`Ã©` for `é`) | 2.00% |
| D26 | ref_fx_daily | missing dates (weekends + 3 random gaps) | — |
| D27 | all CSV exports | one file with `;` delimiter and `,` decimal (EU locale) | — |
| D28 | all CSV exports | one file UTF-16 LE with BOM | — |
| D29 | all CSV exports | one file with 3 junk header lines and a totals footer row | — |
| D30 | fact_orders | one month (2022-07) partition file missing | — |

### 2.3 Generator rules (for reproducibility)

- Customers: segment ∈ {Consumer 52%, Corporate 30%, Home Office 18%}; region from store; signup uniform 2018–2024; birth year normal(1982, 12) clipped 1940–2006.
- Products: lognormal list price (μ=4, σ=1.2), cost = price × U(0.45, 0.8).
- Orders: customer drawn with Zipf(1.3) (Pareto-shaped revenue); qty ~ Poisson(2)+1; discount ∈ {0, 0.05, 0.1, 0.15, 0.2} with probs {.6,.15,.12,.08,.05}.
- Churn label: logistic of (recency, frequency, monetary, complaints, tenure) + noise → known ground-truth coefficients (lets you check ML feature importance direction).
- Survey text: templated sentences with sentiment ground truth (positive/neutral/negative) so sentiment accuracy can be measured.

---

## 3. Side datasets (format & specialty coverage)

| ID | File | Purpose | Used in |
|---|---|---|---|
| X01 | `orders_2024.xlsx` — 3 sheets, one named range, one Excel Table (`tblOrders`), merged header cells, a hidden sheet, a cell comment | Excel connector options | P01 |
| X02 | `orders_legacy.xls` (BIFF8) | legacy Excel | P01 |
| X03 | `orders.xlsb` | binary Excel | P01 |
| X04 | `orders_eu.csv` — `;` delimited, `,` decimal, `dd.mm.yyyy` | locale parsing | P01, P03 |
| X05 | `orders_fixed.txt` — fixed-width | fixed-width import | P01 |
| X06 | `orders.json` — nested arrays + objects, 4 levels deep | JSON flattening | P01, P04 |
| X07 | `orders.ndjson` | line-delimited JSON | P01 |
| X08 | `orders.xml` with namespaces + attributes | XML parsing | P01 |
| X09 | `orders.parquet` (snappy), `orders.avro`, `orders.orc` | columnar formats | P01 |
| X10 | `invoice_scans/*.pdf` — 20 PDFs with a table on page 2 | PDF table extraction | P01, P11 |
| X11 | `receipts/*.jpg` — 50 photographed receipts | OCR / image processing | P11 |
| X12 | `stores.shp` / `stores.geojson` / `regions.kml` / `regions.topojson` | spatial formats | P01, P11 |
| X13 | `monthly_folder/2024-01.csv` … `2024-12.csv` (one with an extra column, one with a renamed column) | folder combine + schema drift | P01, P05 |
| X14 | `report.html` — 3 HTML tables | web table scraping | P01 |
| X15 | `api_mock` — REST endpoint, paginated (cursor + offset variants), OAuth2 + API-key, rate-limited 10 rq/s | REST connector | P01 |
| X16 | `orders.sas7bdat`, `orders.sav` (SPSS), `orders.dta` (Stata) | statistical file formats | P01 |
| X17 | `model.pmml`, `model.onnx` | model import | P10 |
| X18 | `social_graph.csv` — edges (from, to, weight) | network analysis | P11 |
| X19 | `sensor_stream` — Kafka topic, 1k events/s | streaming | P01, P18 |
| X20 | `corpus/*.txt` — 1,000 product reviews, 3 languages | text mining | P11 |
| X21 | `gl_entries.csv` — accounting with debit/credit and fiscal periods (FY starts April) | fiscal calendars, finance functions | P06, P08 |
| X22 | `email.msg` / `.eml` with CSV attachment | email/attachment ingestion | P01 |
| X23 | `orders.zip` / `.gz` / `.tar.gz` containing CSVs | compressed archives | P01 |
| X24 | `sharepoint_list` / `google_sheet` mock | SaaS list connectors | P01 |
