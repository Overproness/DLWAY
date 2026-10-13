# P11 — Specialty Processing: Text, Geospatial, Time Series, Graph, Documents & Images

**Goal:** the specialty extensions that power users rely on: KNIME Text Processing / Geospatial / Network / Image Processing, Alteryx Spatial / Intelligence Suite, Tableau spatial calcs & maps, Power BI maps & text analytics (Cognitive Services / AI Insights).
**Input:** survey_responses, support_tickets, X20 corpus, dim_store / dim_geo / X12 shapes, ref_fx_daily, fact_web_sessions, X18 graph, X10 PDFs, X11 images.

---

## Stage A — Text mining & NLP

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P11.S001 ★ | Strings → Documents (title, body, metadata) | [KN] | | |
| P11.S002 ★ | Tokenization (word, sentence; language-specific incl. CJK) | [KN][AX] | | |
| P11.S003 ★ | Preprocessing: lowercase, punctuation erasure, stop-word filter (built-in & custom lists, 12 languages), number filter, N-chars filter | [KN][AX] | | |
| P11.S004 | Stemming (Porter, Snowball) / lemmatization | [KN][AX] | | `running` → `run` |
| P11.S005 | POS tagging, NER (person, org, location), dictionary tagger | [KN][AX] | | product names tagged |
| P11.S006 ★ | Bag of words, term frequency, TF-IDF, document vectors | [KN][AX] | | |
| P11.S007 | N-grams, keyword extraction (chi², Keygraph, RAKE) | [KN][AX] | | |
| P11.S008 ★ | Word cloud / tag cloud | [KN Tag Cloud][TB (packed text)][PBI Word Cloud visual] | | |
| P11.S009 ★ | Sentiment analysis (lexicon-based & ML; AI service) | [KN][AX][PBI AI Insights Text Analytics] | | accuracy vs generator ground truth ≥ 85% |
| P11.S010 | Language detection | [KN][AX][PBI AI Insights] | | 12 languages identified |
| P11.S011 | Topic modelling (LDA) | [KN Topic Extractor][AX] | k = 8 | topic-term table |
| P11.S012 | Text classification (support ticket category) | [KN][AX] | | macro-F1 reported |
| P11.S013 | Document similarity / clustering / dedupe | [KN] | | |
| P11.S014 | Embeddings + semantic search | [KN AI ext][AX] | | |
| P11.S015 | Translation | [KN][PBI][XL TRANSLATE] | | |
| P11.S016 | Regex parsing of logs / free text into fields | [KN][AX RegEx] | | |
| P11.S017 | Summarization / LLM extraction to columns | [KN AI][AX][XL COPILOT()] | P19 | |

## Stage B — Geospatial

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P11.S030 ★ | Geographic role assignment & built-in geocoding (country, state, city, postcode, airport, area code, CBSA) | [TB][PBI (Bing/Azure Maps)] | | Mini: 5 store cities recognised; ambiguous `Paris` resolved by country |
| P11.S031 | Custom geocoding import | [TB][KN][AX] | | |
| P11.S032 ★ | Address geocoding & reverse geocoding | [KN Geocoding][AX Street Geocoder] | | |
| P11.S033 ★ | Read spatial files: Shapefile, GeoJSON, KML, TopoJSON, GeoPackage, MapInfo, Esri gdb, WKT/WKB | [TB][KN Geo][AX][PBI shape map] | | X12 |
| P11.S034 ★ | Create point from lat/long | [TB MAKEPOINT][KN][AX Create Points] | | |
| P11.S035 | Lines between points / flight paths | [TB MAKELINE][AX Poly-Build] | | store → customer lines |
| P11.S036 ★ | Distance (great-circle) | [TB DISTANCE][KN][AX Distance] | km/miles | NYC Flagship → Paris Rive ≈ 5,837 km |
| P11.S037 ★ | Buffer / radius / trade area | [TB BUFFER][AX Trade Area][KN] | 10 km | |
| P11.S038 ★ | Spatial join (point-in-polygon, intersects, within, contains) | [TB][AX Spatial Match][KN] | | each store assigned to region polygon |
| P11.S039 | Spatial aggregation (dissolve/union polygons) | [TB][AX Spatial Process][KN] | | |
| P11.S040 | Nearest neighbour (find nearest store per customer) | [AX Find Nearest][KN] | | |
| P11.S041 | Drive-time / isochrones / routing | [AX][KN (OSM)] | | |
| P11.S042 | Spatial grids: H3 hexbin, geohash, Tableau `HEXBINX/HEXBINY` | [TB][KN][AX] | | |
| P11.S043 | Coordinate reference system reprojection (EPSG:4326 ↔ 3857) | [KN][AX] | | |
| P11.S044 | Area / perimeter / centroid / simplify | [TB AREA][KN][AX] | | |
| P11.S045 | Spatial autocorrelation (Moran's I), hot-spot (Getis-Ord) | [KN Spatial Statistics] | | |
| P11.S046 | Demographic enrichment (census data join) | [AX][TB] | | |

## Stage C — Time series processing

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P11.S060 ★ | Resample / aggregate to period (day → week → month) | all | |
| P11.S061 ★ | Fill gaps / regularize series (date scaffold) | [KN Timestamp Alignment][TB densification][AX] | ref_fx_daily: every calendar day present |
| P11.S062 | Interpolation (linear / previous / next) | [KN][AX] | |
| P11.S063 ★ | Lag, lead, differencing, seasonal differencing | [KN][AX] | |
| P11.S064 | Rolling statistics (window by rows vs by time span) | [KN][SQL] | 7-day vs 7-row windows differ on irregular series |
| P11.S065 | Seasonality / autocorrelation (ACF/PACF) plot | [KN] | |
| P11.S066 | Decomposition (STL) | [KN][AX] | |
| P11.S067 | Change-point detection | [KN][PBI anomaly] | |
| P11.S068 | Time-zone-aware bucketing | [KN][PQ] | events near midnight UTC bucket by local day |
| P11.S069 | Sessionization (gap rule) | [KN][AX] | P08.S120 |
| P11.S070 | Event sequence / path analysis (Sankey of page paths) | [KN][PBI Sankey visual] | |

## Stage D — Graph / network analysis

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P11.S080 | Build graph from edge table (X18) | [KN Network][AX] | |
| P11.S081 | Centrality: degree, betweenness, closeness, PageRank | [KN] | |
| P11.S082 | Community detection | [KN] | |
| P11.S083 | Shortest path | [KN][AX] | |
| P11.S084 | Network visualization (force-directed) | [KN Network Viewer][PBI Network Navigator visual] | |
| P11.S085 | Recursive hierarchy traversal (org chart from employees) | [KN Recursive Loop][PQ recursion][DAX PATH] | GOLD-14 |

## Stage E — Documents & images

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P11.S100 ★ | PDF table extraction | [PQ PDF connector][KN Tika/PDF Parser][AX] | X10: page-2 table extracted from all 20 PDFs, unioned |
| P11.S101 | PDF text extraction with layout | [KN Tika] | |
| P11.S102 | OCR on images / scanned PDFs | [KN (Tess4J)][AX Intelligence Suite] | X11 receipts: total amount extracted ≥ 90% |
| P11.S103 | Image read / metadata / resize / features | [KN Image Processing] | |
| P11.S104 | Image classification (pretrained) | [KN DL][AX] | |
| P11.S105 | Barcode / QR decode | [AX] | |
| P11.S106 | Word / PowerPoint document reading & generation | [KN Docx/PPTX][AX Reporting] | P16 |
