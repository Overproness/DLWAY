# P09 — Statistics, Forecasting, What-If & Optimization

**Goal:** match Excel's Analysis ToolPak / Solver / Goal Seek / Scenario Manager / Data Tables / Forecast Sheet, KNIME's statistics nodes, Tableau's analytics pane (trend, forecast, cluster, distribution bands) and Power BI's analytics pane / what-if parameters.
**Input:** Mini (`stg_orders_enriched`) for exact values, Full for forecasting/seasonality.

---

## Stage A — Descriptive statistics

| Step | Feature | Tools | Expected on Mini `sales` (12 orders) |
|---|---|---|---|
| P09.S001 ★ | Descriptive Statistics report | [XL ToolPak][KN Statistics][AX Field Summary] | n 12, sum 6315, mean 526.25, median 200, mode 200, min 50, max 2280, range 2230, std.s 683.0917, var.s 466614.2045, skew 1.8646, kurt 3.2205, std error 197.1916 (GOLD-30) |
| P09.S002 | Confidence level for mean | [XL ToolPak] | 95%: t(0.975,11)=2.2010 × 197.1916 = 434.0 |
| P09.S003 ★ | Quartiles under each method | all | INC (linear) Q1 100 / Q3 692.5; EXC Q1 100 / Q3 997.5; Tukey hinges / nearest-rank differ (SEM-04) |
| P09.S004 | Histogram with bins (ToolPak Histogram incl. Pareto-sorted & cumulative %) | [XL][KN][TB bins] | GOLD-20 |
| P09.S005 | Rank and Percentile tool | [XL ToolPak] | GOLD-09 |
| P09.S006 | Frequency tables & crosstabs with χ² | [KN Crosstab][AX Contingency Table] | ship_mode × is_Technology: `[[1,4],[4,3]]` χ²=1.6555, p=0.1982 (GOLD-34) |
| P09.S007 | Correlation & covariance matrices | [XL ToolPak][KN] | corr(qty,sales) = −0.2679; corr(unit_price,sales) = 0.9105 (GOLD-31) |
| P09.S008 | Box-and-whisker stats | [XL box chart][TB][PBI] | whiskers to 1.5 IQR → O1005 shown as outlier |
| P09.S009 | Weighted statistics | [KN][AX] | |
| P09.S010 | Distribution fitting (normal, lognormal, Poisson) + QQ plot | [KN][AX][JMP-style] | |

## Stage B — Inferential statistics

Groups: Express sales `{540, 50, 100, 75, 270}`, Standard sales `{1200, 200, 2280, 200, 150, 1150, 100}`.

| Step | Test | Tools | Expected |
|---|---|---|---|
| P09.S020 ★ | t-Test: two-sample, unequal variances (Welch) | [XL ToolPak / T.TEST type 3][KN Independent groups t-test] | t = −1.6824, df = 7.0036, p(two-tail) = 0.1363 (GOLD-32) |
| P09.S021 ★ | t-Test: two-sample, equal variances | [XL T.TEST type 2][KN] | t = −1.4322, df = 10, p = 0.1826 |
| P09.S022 | t-Test: paired | [XL type 1][KN Paired t-test] | |
| P09.S023 | One-sample t-test (μ₀ = 300) | [KN Single sample t-test] | t = 1.1474, df 11, p = 0.2756 |
| P09.S024 | z-Test two sample for means (known variances) | [XL ToolPak] | |
| P09.S025 | F-Test two-sample for variances | [XL ToolPak][XL F.TEST] | F = 16.1966 (Standard/Express), p(one-tail) = 0.0089 |
| P09.S026 ★ | ANOVA single factor | [XL ToolPak][KN One-way ANOVA] | sales by category: SSB 1,818,156.25, SSW 3,314,600, F = 2.4684, df (2, 9), p = 0.1398 |
| P09.S027 | ANOVA two-factor with/without replication | [XL ToolPak] | |
| P09.S028 | Chi-square test of independence / goodness of fit | [KN][XL CHISQ.TEST] | GOLD-34 |
| P09.S029 | Non-parametric: Mann-Whitney U, Wilcoxon, Kruskal-Wallis, Kolmogorov-Smirnov, Shapiro-Wilk | [KN] | |
| P09.S030 | Fisher's exact test, McNemar, proportion z-test | [KN][AX] | |
| P09.S031 | Multiple comparison correction (Bonferroni, Holm, BH-FDR) | [KN] | |
| P09.S032 | A/B test calculator (sample size, power, MDE) | [AX][custom] | |
| P09.S033 | Bootstrap confidence intervals | [KN Bootstrap Sampling] | seed-reproducible |

## Stage C — Regression & modelling (statistical)

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P09.S040 ★ | Simple linear regression (ToolPak Regression output: coefficients, SE, t, p, R², adj R², ANOVA table, residuals, standardized residuals, line-fit plot, normal probability plot) | [XL][KN Linear Regression Learner] | monthly sales ~ month#: slope −175.8571, intercept 1668, R² 0.1260 (GOLD-35) |
| P09.S041 ★ | Multiple linear regression | [XL ToolPak / LINEST][KN][AX] | sales ~ qty + unit_price: b₀ 77.4343, b_qty 2.7995, b_price 1.2446, R² 0.8320, adj R² 0.7947 (GOLD-36) |
| P09.S042 | Polynomial regression | [KN][XL trendline order 2–6] | |
| P09.S043 | Logistic regression (with odds ratios) | [KN][AX] | P10 |
| P09.S044 | Regularized (ridge/lasso/elastic net) | [KN][AX] | |
| P09.S045 | Stepwise feature selection | [KN Feature Selection Loop][AX Stepwise] | |
| P09.S046 | Regression diagnostics: VIF, Durbin-Watson, Cook's distance, leverage, heteroscedasticity tests | [KN][AX] | |
| P09.S047 ★ | Chart trendlines: linear, exponential, logarithmic, polynomial, power, moving average; show equation & R² on chart; forecast forward/backward; set intercept | [XL][TB trend lines][PBI trend line] | Tableau "Describe trend model" shows p-value & R² |
| P09.S048 | Trend per pane / per colour | [TB] | separate line per region |

## Stage D — Forecasting

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P09.S060 ★ | Forecast Sheet / exponential smoothing (AAA ETS) | [XL Forecast Sheet / FORECAST.ETS][TB forecast][PBI analytics forecast] | horizon, seasonality (auto/manual), CI 95%, missing-point fill (interpolate/zero), aggregation of duplicates | Full monthly: seasonality 12 detected; forecast band drawn |
| P09.S061 | Model type choice: additive / multiplicative trend & season | [TB forecast options] | | |
| P09.S062 | Describe forecast (model params, quality metrics: RMSE, MAE, MASE, MAPE, AIC) | [TB] | | |
| P09.S063 | Ignore last N periods (incomplete) | [TB][PBI] | | |
| P09.S064 | ARIMA / auto-ARIMA / Prophet-like | [KN ARIMA Learner/Predictor][AX TS tools][PBI R/Py visual] | | |
| P09.S065 | Seasonal decomposition (trend/season/residual) | [KN][AX] | | |
| P09.S066 | Back-testing / holdout evaluation | [KN][AX] | | |
| P09.S067 | Forecast on Mini (degenerate case: 6 points) | [XL FORECAST.LINEAR] | | m7 = 437.00 (GOLD-35) |

## Stage E — What-if analysis

Base: non-cancelled sales 6115, non-cancelled cost 4050, profit 2065. Scenario lever `u` = extra across-the-board discount: `profit(u) = 6115·(1−u) − 4050`.

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P09.S080 ★ | Goal Seek | [XL] | set `profit` cell to 0 by changing `u` | u = 33.77% (GOLD-37) |
| P09.S081 ★ | Goal Seek on a row-level target | [XL] | O1001: what discount makes profit 300? `1200(1−d) − 800 = 300` | d = 8.33% |
| P09.S082 ★ | Data Table (one-variable) | [XL What-If Data Table] | u ∈ {0, 5, …, 30%} | 2065, 1759.25, 1453.50, 1147.75, 842.00, 536.25, 230.50 (GOLD-37) |
| P09.S083 | Data Table (two-variable) | [XL] | u × price change p | grid recalculates on input change |
| P09.S084 ★ | Scenario Manager + Scenario Summary / Scenario PivotTable report | [XL] | Base (u=0), Promo (u=10%), Deep (u=25%) | summary sheet: 2065 / 1453.50 / 536.25 |
| P09.S085 ★ | What-if parameter driving a measure | [PBI What-if parameter][TB parameter] | slider 0–30%; `[Profit what-if] = [Sales]*(1-u) - [Cost]` | slider at 10% → 1453.50 |
| P09.S086 | Parameter actions (pick parameter value by clicking a mark) | [TB] | | |
| P09.S087 | Sensitivity / tornado analysis | [AX][custom] | ±10% on price, cost, volume | ranked bars |
| P09.S088 | Monte Carlo simulation | [AX Simulation Sampling][KN][XL RAND + data table] | 10,000 runs, seed | P5/P50/P95 of profit stable to ±1% between runs with same seed = identical |
| P09.S089 | Break-even analysis chart | [XL][TB] | | |

## Stage F — Optimization

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P09.S100 ★ | Solver — Simplex LP | [XL Solver][AX Optimization][KN (LP node / Python)] | maximize `60x + 13y + 200z` s.t. `2x + 0.5y + 5z ≤ 100` (assembly hrs), `4x + y + 12z ≤ 220` (sqft), `z ≤ 10`, `x,y,z ≥ 0` | x = 25, y = 0, z = 10, objective 3500 (GOLD-38) |
| P09.S101 | Integer / binary constraints | [XL Solver int/bin][AX] | same with integers | same optimum (3500) |
| P09.S102 | GRG Nonlinear | [XL Solver] | maximize revenue under price elasticity `q = a·p^−e` | |
| P09.S103 | Evolutionary solver (non-smooth) | [XL Solver] | | |
| P09.S104 | Solver reports: Answer, Sensitivity (shadow prices, reduced costs), Limits | [XL] | shadow price of assembly-hrs constraint reported | |
| P09.S105 | Save/load solver model; multiple models per sheet | [XL] | | |
| P09.S106 | Optimization loops / parameter optimization | [KN Parameter Optimization Loop] | brute force / hill climbing / Bayesian | P10 |

## Stage G — Analytics pane (chart-overlaid statistics)

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P09.S120 ★ | Constant line, average line, median line, min/max line, percentile line | [TB][PBI][XL] | average line on order bar chart at 526.25 |
| P09.S121 ★ | Reference band (between two values or ±σ) | [TB][PBI shaded area] | |
| P09.S122 | Distribution band (confidence interval, standard deviation, quantiles) | [TB] | |
| P09.S123 | Totals & subtotals | [TB][PBI] | |
| P09.S124 | Box plot overlay | [TB] | |
| P09.S125 ★ | Clustering (k-means, auto k with Calinski-Harabasz) | [TB Cluster][PBI clustering][KN] | P10 |
| P09.S126 | Error bars | [PBI][XL] | |
| P09.S127 | Symmetry / X-Y constant lines, quadrant chart | [PBI scatter][TB] | |
