# P12 — Visualization

**Goal:** every chart type, encoding channel, formatting control and analytic overlay found in Excel charts, Power BI core + AppSource visuals, Tableau Show Me / Marks card, KNIME JavaScript/Plotly views and Qlik.
**Input:** GlobalMart model (P07) + calculations (P08/P09).
**Output:** a chart library — one sheet/visual per step — reused by dashboards in P13.

Each chart step specifies the **data binding on Mini** so the rendered marks can be checked (bar heights / labels must equal the gold numbers).

---

## Stage A — Authoring paradigm

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P12.S001 ★ | Drag fields onto shelves / wells (Rows, Columns, Values, Legend, Axis, Tooltips, Small multiples) | [TB][PBI] | |
| P12.S002 ★ | Marks card: Color, Size, Label/Text, Detail, Tooltip, Shape, Path, Angle | [TB] | |
| P12.S003 ★ | Show Me / visual recommendation from selected fields | [TB Show Me][XL Recommended Charts][PBI Copilot] | 1 date + 1 measure → line suggested |
| P12.S004 ★ | Discrete vs continuous fields (blue/green pills) → headers vs axes | [TB] | `MONTH(order_date)` discrete → 6 headers; continuous → time axis |
| P12.S005 ★ | Dimension vs measure, aggregation change on pill (SUM/AVG/COUNTD/…) | [TB][PBI] | |
| P12.S006 | Measure Names / Measure Values (multiple measures in one pane) | [TB] | |
| P12.S007 | Dual axis / combined axis, synchronize axis | [TB][PBI combo][XL secondary axis] | |
| P12.S008 | Mark type override (automatic, bar, line, area, square, circle, shape, text, map, pie, Gantt, polygon, density) | [TB] | |
| P12.S009 | Chart from PivotTable (PivotChart) with field buttons | [XL] | |
| P12.S010 | Chart from selected cell range with auto series detection (rows vs columns) | [XL] | |
| P12.S011 | Spec/grammar-based custom visual (Vega-Lite / Deneb, D3, Plotly, ggplot) | [PBI Deneb/R/Py visuals][KN Generic JS view][TB viz extensions] | |

## Stage B — Chart catalog

| Step | Chart | Tools | Mini binding | Check |
|---|---|---|---|---|
| P12.S020 ★ | Clustered column/bar | all | Region × Sales | East 3900, Asia 1500, West 640, Europe 200, Unknown 75 |
| P12.S021 ★ | Stacked column/bar | all | Region × Sales by Category | East stack = 320 + 100 + 3480 |
| P12.S022 ★ | 100% stacked column/bar | all | | each bar = 100% |
| P12.S023 ★ | Line (single / multi-series, markers, step line, smoothed) | all | Month × Sales | 1740, 250, 2480, 250, 1225, 370 |
| P12.S024 ★ | Area / stacked area / 100% area | all | | |
| P12.S025 ★ | Combo (column + line, dual axis) | all | Month × Sales (bar) + Running total (line) | line ends 6315 |
| P12.S026 ★ | Pie / donut | all | Category share | Tech 78.07%, Furniture 17.18%, Office Supplies 4.75% |
| P12.S027 ★ | Scatter / bubble (size, colour, play axis animation) | all | qty vs sales, size = profit | r = −0.2679 visually weak |
| P12.S028 ★ | Histogram | all | sales bins of 500 | [0,500):8, [500,1000):1, [1000,1500):2, [2000,2500):1 |
| P12.S029 ★ | Box & whisker | [XL][TB][PBI custom][KN] | sales | outlier O1005 |
| P12.S030 ★ | Heat map / highlight table | [TB][PBI matrix CF][XL CF] | Region × Category | GOLD-05 shading |
| P12.S031 ★ | Treemap | all | Category › Sub-category | |
| P12.S032 | Sunburst | [XL][PBI custom][KN] | Category › Sub-category › Product | |
| P12.S033 ★ | Waterfall / bridge | [XL][PBI][TB (Gantt trick)] | Gross 6575 → −discounts 260 → Sales 6315 → −cost 4150 → Profit 2165 | ends at 2165 |
| P12.S034 ★ | Funnel | [XL][PBI][TB] | | |
| P12.S035 ★ | Gauge / bullet chart / KPI card / multi-row card | [PBI][TB bullet][XL (doughnut trick)] | East Q1 actual 3530 vs target 3000 | 117.67% |
| P12.S036 ★ | Table & matrix / crosstab with subtotals & grand totals, stepped layout | all | | GOLD-05 |
| P12.S037 ★ | Filled (choropleth) map | all | Sales by **store** country / by **customer** country | store: USA 4615, China 1500, France 200, Germany 0 · customer: USA 4540, China 1350, France 200, Pakistan 150, (null) 75 — the two must not be confused when both tables have `country` |
| P12.S038 ★ | Symbol / bubble map | all | stores sized by sales | S5 Berlin bubble = 0 |
| P12.S039 | Density / heat map on map | [TB density mark][PBI Azure Maps heat] | | |
| P12.S040 | Shape map / custom polygons / background image map | [PBI shape map][TB custom polygons, background images] | | |
| P12.S041 | Flow / origin-destination map | [TB MAKELINE][PBI flow map visual] | | |
| P12.S042 | Map layers (multiple marks layers, Tableau 2020.4+) | [TB][PBI Azure Maps layers] | | |
| P12.S043 ★ | Gantt | [TB][PBI custom] | order→ship durations | O1005 bar 5 days |
| P12.S044 | Bullet graph | [TB][PBI custom] | | |
| P12.S045 | Pareto chart (bars + cumulative % line) | [XL][TB][PBI] | customers | cumulative ends 100%, A/B cut at 80% (GOLD-15) |
| P12.S046 | Radar / spider | [XL][PBI custom] | | |
| P12.S047 | Stock / candlestick / OHLC | [XL][PBI custom] | | |
| P12.S048 | Surface / 3-D / contour | [XL] | | |
| P12.S049 | Ribbon chart | [PBI] | rank changes by month | |
| P12.S050 | Decomposition tree / key influencers | [PBI] | P19 | |
| P12.S051 | Sankey / chord / alluvial | [PBI custom][TB (extension)] | Segment → Category flow | |
| P12.S052 | Slope chart, dumbbell, lollipop | [TB][PBI custom] | | |
| P12.S053 | Bump chart | [TB] | | |
| P12.S054 | Sparklines (in-cell / in-table) | [XL sparklines][PBI table sparklines][TB] | | |
| P12.S055 | Small multiples / trellis / facet | [PBI small multiples][TB (rows × cols)][KN] | Sales by month per region | 5 panels |
| P12.S056 | Calendar heat map | [TB][PBI custom] | | |
| P12.S057 | Word cloud | [PBI custom][TB][KN] | P11 | |
| P12.S058 | Violin / beeswarm / strip / jitter | [TB][PBI custom][KN] | | |
| P12.S059 | Population pyramid / butterfly | [TB][XL] | | |
| P12.S060 | Marimekko / mosaic | [TB][PBI custom] | | |
| P12.S061 | Control chart (SPC) | [TB][PBI custom] | | |
| P12.S062 | Network / graph | [PBI custom][KN] | | |
| P12.S063 | Org chart / hierarchy tree | [PBI custom][KN] | employees | 4 levels |
| P12.S064 | Text table / big number / multi-row card / new card visual | all | | |
| P12.S065 | Image / web content / video tiles | [PBI][TB dashboards] | | |
| P12.S066 | Scatter matrix (SPLOM) / parallel coordinates | [KN][TB] | | |
| P12.S067 | ROC / lift / confusion matrix views | [KN] | P10 | |
| P12.S068 | Paginated table (pixel-perfect, repeat headers) | [PBI Report Builder] | P16 | |
| P12.S069 | Slicer as visual (list, dropdown, between-slider, relative date, hierarchy, button/tile slicer) | [PBI][TB filter cards][XL slicers & timelines] | P13 | |

## Stage C — Encodings & mark controls

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P12.S080 ★ | Colour by dimension (categorical palette) and measure (sequential/diverging, stepped, centre value, reversed) | all | diverging centred on 0 for profit |
| P12.S081 ★ | Custom palettes, per-member colour assignment persists across sheets | [TB][PBI theme] | `East` always same colour |
| P12.S082 | Opacity, borders, halos, mark size slider | [TB] | |
| P12.S083 | Shape palettes & custom shapes | [TB][XL markers] | |
| P12.S084 ★ | Data labels: show/hide, position, font, number format, show only min/max/most recent, label overlap avoidance | all | |
| P12.S085 ★ | Sort axis by measure / alphabetical / manual drag / by field | all | bars descending by sales |
| P12.S086 ★ | Axis: range (auto/uniform/independent/fixed), log scale, reversed, tick marks, gridlines, zero line, date axis vs category axis, axis titles | all | |
| P12.S087 | Break/gap handling on line charts (show missing values as gaps, zero, or connect) | [TB][PBI][XL] | |
| P12.S088 | Binned continuous axis vs categorical axis for dates | [PBI][TB] | |
| P12.S089 | Concatenate labels / hierarchical axis | [PBI][XL multi-level category labels] | |
| P12.S090 | Error bars / confidence bands | [PBI][XL] | |
| P12.S091 | Annotations (mark, point, area) and callouts | [TB annotations][XL text boxes][PBI (shapes/text)] | |
| P12.S092 | Rich tooltips: field list, custom text, viz-in-tooltip / report-page tooltip | [TB Viz in Tooltip][PBI report page tooltip] | hover East → mini bar of categories |
| P12.S093 | Animation (play axis, transitions) | [PBI scatter play axis][TB animations] | |

## Stage D — Formatting & theming

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P12.S100 ★ | Theme files (JSON) / workbook themes / chart styles & colour sets | [PBI theme JSON][TB workbook formatting][XL chart styles] | import theme → all visuals restyle |
| P12.S101 ★ | Title, subtitle, dynamic title from measure (`"Sales for " & SELECTEDVALUE(region)`) | [PBI conditional title][TB `<field>` in title] | select East → "Sales for East" |
| P12.S102 ★ | Conditional formatting: background, font colour, data bars, icons, web URL, rules vs gradient vs field value | [PBI][XL][TB (calc-colour)] | |
| P12.S103 | Number formats (custom, K/M/B auto units, currency, %, locale) | all | 6315 → `$6.3K` |
| P12.S104 | Fonts, padding, borders, shadows, background images, transparency | all | |
| P12.S105 | Format painter | [PBI][XL][TB copy formatting] | |
| P12.S106 | Grid lines / zebra banding / row dividers in tables | all | |
| P12.S107 | Accessibility: alt text, tab order, high-contrast mode, colour-blind safe palette, screen-reader table view | [PBI][TB] | WCAG AA contrast |
| P12.S108 | Responsive visuals (auto-hide labels on resize) | [PBI] | |
| P12.S109 | Localization of number/date formats per viewer locale | [PBI][TB] | |

## Stage E — Analytics overlays (charts)

See P09 Stage G — reference lines/bands/distributions, trend lines, forecast, clusters, totals — each must be available on the relevant chart types here. Additionally:

| Step | Feature | Tools |
|---|---|---|
| P12.S120 | Min/max/average markers on line | [PBI][TB] |
| P12.S121 | Target line per category (reference line per cell / per pane) | [TB] |
| P12.S122 | "Show missing values" / "show empty rows" | [TB][PBI "show items with no data"] — `S5 Berlin` appears with 0 |
| P12.S123 | Null indicator ("1 null" badge) | [TB] |

## Stage F — Chart interaction primitives (used by P13)

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P12.S140 ★ | Hover tooltip | all | |
| P12.S141 ★ | Select marks (click, ctrl-click, lasso/rectangle/radial) | [TB][PBI] | |
| P12.S142 ★ | Keep only / exclude from selection | [TB][PBI] | |
| P12.S143 ★ | Drill down / up / expand next level / drill mode toggle | [PBI][TB +/− hierarchy] | Category → Sub-category |
| P12.S144 ★ | View data / see records behind a mark | [TB View Data][PBI Show as table / see records] | East → 5 rows |
| P12.S145 | Zoom / pan (maps & axes), map search | [TB][PBI] | |
| P12.S146 | Create group/set from selection | [TB] | |
| P12.S147 | Focus mode / pop-out visual | [PBI][TB] | |
| P12.S148 | Copy visual as image / copy data | [PBI][TB] | |
| P12.S149 | Export underlying / summarized data from a visual | [PBI][TB] | P16 |
