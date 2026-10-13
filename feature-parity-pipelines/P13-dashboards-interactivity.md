# P13 — Dashboards, Interactivity & Storytelling

**Goal:** assemble the chart library from P12 into interactive dashboards with every filtering, navigation and interaction pattern found in Power BI reports, Tableau dashboards & stories, Excel dashboards (slicers/timelines) and KNIME data apps.
**Output:** four dashboards + one story:
1. **Executive Overview** (KPIs, trend, map, top-N)
2. **Sales Explorer** (cross-filtering, drill, parameters)
3. **Customer 360** (drill-through target, RFM, cohort)
4. **Data Quality Monitor** (from P02)
5. **Story: "H1 2024 Review"**

---

## Stage A — Layout & containers

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P13.S001 ★ | Canvas size presets & custom (fixed, automatic, range; 16:9, letter, custom px) | [PBI][TB] | |
| P13.S002 ★ | Tiled vs floating objects, z-order, snap-to-grid, alignment & distribution tools | [TB][PBI] | |
| P13.S003 ★ | Layout containers (horizontal/vertical), distribute evenly, padding/margins | [TB] | resizing window reflows |
| P13.S004 | Grouping visuals, selection pane, layer visibility | [PBI][TB] | |
| P13.S005 ★ | Text boxes, images, shapes, web page object, blank/spacer, navigation buttons, download buttons | [PBI][TB] | |
| P13.S006 ★ | Multiple pages / tabs, hidden pages, page navigation | [PBI][TB][XL sheets] | |
| P13.S007 ★ | Device-specific / mobile layout | [PBI mobile layout][TB device designer] | phone layout shows 3 KPIs + trend only |
| P13.S008 | Dashboard extensions / custom objects | [TB Extensions][PBI custom visuals] | |
| P13.S009 | Show/hide container toggle button | [TB][PBI bookmark] | filter panel collapsible |
| P13.S010 | Templates (report templates `.pbit`, Tableau accelerators) | [PBI][TB] | |

## Stage B — Filtering

| Step | Feature | Tools | Config | Expected on Mini |
|---|---|---|---|---|
| P13.S020 ★ | Filter scopes: visual / page / report(all pages) / drill-through; Tableau: this sheet / selected sheets / all using this data source / all using related data sources | [PBI filter pane][TB] | | |
| P13.S021 ★ | Filter types: basic list, advanced (contains/starts with/is blank), Top N (by measure), relative date, relative time, include/exclude, wildcard, condition | [PBI][TB] | Top 2 regions by Sales | East, Asia |
| P13.S022 ★ | Slicers: list, dropdown, tile/buttons, between-range slider, relative date, hierarchy slicer, single vs multi select, "select all", search box | [PBI][XL slicers][TB quick filters] | Region slicer = East | KPI Sales = 3900 |
| P13.S023 ★ | Timeline slicer | [XL timeline][PBI custom][TB range of dates] | Feb–Mar | Sales = 2730 |
| P13.S024 ★ | Sync slicers across pages | [PBI] | | |
| P13.S025 ★ | Quick filter display modes: single value list/dropdown/slider, multiple values list/dropdown/custom list, wildcard match, "only relevant values" vs "all values in database" vs "all values in context" | [TB] | Segment filter "only relevant values" after Region = Europe | shows only Corporate |
| P13.S026 ★ | Context filters (order of operations, Top N within context) | [TB] | Top 1 product **within** Region=West (context filter) vs Region=West as a normal dimension filter | with context: Office Chair (540); without context: Top-1 is computed globally first (Laptop Pro 14) and then West filter removes it → **empty view** |
| P13.S027 | Data source filters & extract filters | [TB] | | |
| P13.S028 | Cascading / dependent filters | all | Category → Sub-category list narrows | |
| P13.S029 | Filter on measure (value filter) | all | customers with Sales > 1000 | C004, C001, C003 |
| P13.S030 | Locked / hidden filters for viewers | [PBI] | | |
| P13.S031 | "Apply" button on filters (deferred apply) | [PBI apply all slicers][TB apply button] | | |
| P13.S032 | Persistent filters per viewer | [PBI][TB custom views] | | |
| P13.S033 | Filter via URL parameters | [PBI `?filter=`][TB `?Region=East`] | | |
| P13.S034 | Excel AutoFilter / Advanced Filter (criteria range) on grid | [XL] | P14 | |

## Stage C — Interactions between visuals

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P13.S040 ★ | Cross-filter vs cross-highlight (per visual pair configurable: filter / highlight / none) | [PBI edit interactions] | click East in bar → line chart filters, map highlights | line shows East monthly: Jan 1200, Feb 50, Mar 2280, Apr 0, May 0, Jun 370 |
| P13.S041 ★ | Filter action (source sheets, target sheets, run on hover/select/menu, clearing behaviour: show all/keep/exclude) | [TB] | | |
| P13.S042 ★ | Highlight action | [TB] | | |
| P13.S043 ★ | URL action (with field placeholders) | [TB][PBI web URL] | `https://crm/customer/<cust_id>` | |
| P13.S044 ★ | Go-to-sheet / page navigation action | [TB][PBI page navigator, buttons] | | |
| P13.S045 ★ | Parameter actions | [TB] | click a month → parameter `Selected Month` → reference line moves | |
| P13.S046 ★ | Set actions (assign/add/remove values to set) | [TB] | click regions → "selected set" → in/out colouring, proportional brushing | |
| P13.S047 | Change-set-values on hover for drill-down-in-place | [TB] | asymmetric drill (expand only Furniture) | |
| P13.S048 | Multi-select across visuals (ctrl-click) | [PBI][TB] | | |
| P13.S049 | Associative selection states (selected / possible / excluded / alternative) | [QK] | | |
| P13.S050 | Selection bar showing current selections with clear | [QK][PBI filter pane summary] | | |

## Stage D — Drill & navigation

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P13.S060 ★ | Drill-down / drill-up / expand-all-down / drill mode | [PBI][TB][XL PivotChart] | |
| P13.S061 ★ | Drill-through to detail page (keep all filters option, back button, cross-report drill-through) | [PBI] | right-click C001 → Customer 360 page filtered to C001: 3 orders, Sales 1520 |
| P13.S062 ★ | Tooltip page / viz-in-tooltip | [PBI][TB] | |
| P13.S063 ★ | Bookmarks (data, display, current page, selected visuals), bookmark navigator, bookmark groups, slide-show | [PBI] | toggle chart ↔ table view |
| P13.S064 | Story points / data stories | [TB Stories][PBI (bookmarks)][KN data apps] | 5 story points with captions, each preserving filter state |
| P13.S065 | Show-as-table / underlying data | [PBI][TB] | |
| P13.S066 | Q&A / ask a question box on dashboard | [PBI Q&A visual][TB Ask Data/Pulse] | P19 |
| P13.S067 | Personalize visuals (end user changes chart type/fields) | [PBI] | |
| P13.S068 | Custom views / personal bookmarks | [TB][PBI] | |
| P13.S069 | Breadcrumbs / navigation menu / page navigator visual | [PBI][TB] | |

## Stage E — Parameters & dynamic content

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P13.S080 ★ | Parameter types: float/int/string/bool/date/datetime; list/range/all; dynamic list refreshed from field; default value from calc on open | [TB][PBI field params / what-if][XL input cell] | |
| P13.S081 ★ | Swap measure via parameter | [TB CASE][PBI field parameter] | Sales/Profit/Qty toggle |
| P13.S082 ★ | Swap dimension via parameter | [TB][PBI] | Region/Category/Segment |
| P13.S083 ★ | Dynamic Top N via parameter | [TB][PBI TOPN with param] | N = 2 → C004, C001 |
| P13.S084 | Dynamic reference line via parameter | [TB][PBI] | |
| P13.S085 | Dynamic zone visibility (show/hide containers by field/parameter value) | [TB DZV][PBI bookmarks] | |
| P13.S086 | Dynamic titles / text / images (by measure) | [PBI][TB] | |
| P13.S087 | Conditional visibility of visuals | [PBI][TB DZV] | |
| P13.S088 | Calculation-group-driven formatting / measure switch | [PBI] | |

## Stage F — Dashboard construction checklist (concrete build)

### Executive Overview (Mini numbers, no filters)
| Element | Content | Expected |
|---|---|---|
| KPI cards ×6 | Sales, Profit, Margin %, Orders, Customers, AOV | 6315 · 2165 · 34.28% · 12 · 7 · 526.25 |
| KPI with target | H1 Net Sales vs H1 target (sum targets 8900) | 3795 / 8900 = 42.64% |
| Line + forecast | Monthly sales with 3-mo moving average overlay | GOLD-08 |
| Map | Store bubbles sized by sales | S1 largest (3900) |
| Top-N bar | Top 3 products + Others | GOLD-18 |
| Waterfall | Gross → Discounts → Sales → Cost → Profit | 6575 → 6315 → 2165 |
| Slicers | Date range, Region, Category, Segment (synced across pages) | |

### Sales Explorer
| Element | Content |
|---|---|
| Matrix | Region × Category, subtotals, conditional formatting heat map (GOLD-05) |
| Field parameter axis | Region / Category / Segment / Ship mode |
| Scatter | qty vs sales, colour = category, click → filters matrix |
| Decomposition tree | Sales by Region → Category → Product (P19) |

### Customer 360 (drill-through target)
| Element | Content |
|---|---|
| Header card | Name, segment, tier, tenure days, age (GOLD-41) |
| Orders table | order list with running total (GOLD-07a) |
| RFM tiles | R/F/M + score (GOLD-19) |
| Cohort heat map | GOLD-11 (whole-population context, customer's cohort highlighted) |

### Data Quality Monitor
| Element | Content |
|---|---|
| Rule result table | P02 rule results with status icons |
| Trend | DQ score over runs |
| Drill to quarantine rows | |

## Stage G — Performance & UX on dashboards

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P13.S100 | Performance analyzer / recording (per-visual query + render time) | [PBI Performance Analyzer][TB Performance Recording] | P18 |
| P13.S101 | Query reduction options (apply buttons, disable cross-highlight) | [PBI] | |
| P13.S102 | Loading indicators, cancel long query | all | |
| P13.S103 | Keyboard navigation & screen reader | [PBI][TB] | |
| P13.S104 | Undo/redo on canvas, version history | all | |
| P13.S105 | Dark/light mode | [PBI][TB] | |

## Stage H — Excel-style dashboards & KNIME data apps

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P13.S120 | Slicers & timelines connected to multiple PivotTables (Report Connections) | [XL] | one slicer drives 3 pivots |
| P13.S121 | Form controls (combo box, scroll bar, option buttons, check boxes) linked to cells | [XL] | scroll bar drives `u` in P09 data table |
| P13.S122 | Camera tool / linked picture | [XL] | |
| P13.S123 | KNIME Data App (component composite view with widgets: dropdown, slider, date, file upload, refresh button, text output, re-execution on change) | [KN Hub] | business user runs a workflow via web page |
| P13.S124 | Widget nodes → flow variables → re-execute downstream | [KN] | |
