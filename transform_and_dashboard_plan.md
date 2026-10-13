# Transform, measures and visuals: making the data tools work like Excel and Power BI

**Status:** Proposed plan. No application code is changed by this document.

**Written:** 11 October 2026. **Revised the same day:** decisions D1, D4, D7 and D9 recorded; exercise E2, model comparison (M1, M2), SHAP and tuning specified to the level needed to build them.

**Covers:** the Data Hub Transform window, PrepFlow's step forms, formulas and measures, dashboard visuals, dataset versions, train / validation splits, and model evaluation, explanation and tuning.

**How the findings were made:** by reading the code. Nothing was reproduced in a running browser yet. Where a finding still needs that, it says so, and phase P0 does it first.

**Navigation:** [Summary](#1-summary) · [Your points](#2-your-points-and-where-each-is-handled) · [Findings](#3-findings) · [Design](#4-design) · [Order of work](#5-order-of-work) · [Testing](#6-testing) · [Risks](#7-risks) · [Decisions](#8-decisions) · [Out of scope](#9-out-of-scope)

## 1. Summary

Most of the 17 points come from five causes.

1. **One generic form draws every tool.** The Transform window builds each tool's settings from the transform's internal parameter list. It shows every setting at once, uses internal names, and has no control for several settings, so they fall back to a text box. That is the `{}` box under Data type. Better hand-built forms for Data type, Join, Append and Replace values already exist, but only PrepFlow uses them.
2. **The grid is display-only.** It has no editing, no selection and no header menu. PrepFlow's grid already has a header menu with a value list; the Transform window never got it.
3. **Dashboards have no real measures.** A formula such as `SUM([Churned]) / COUNT([customerID])` is worked out once for the whole table, written onto every row, and then the chart adds the rows up again. That is the 186.9K on your Churn Rate % card: 26.54 × 7,043 rows.
4. **Three things are stored where only one screen looks.** A column's display format lives in preview memory that only PrepFlow's grid reads. A column's data type can be lost when a recipe is saved. A rollback moves a pointer that the rest of the app is not told about.
5. **Charts only take numbers as values, and count blanks as zero.** A Yes/No column or `customerID` cannot go on a Values well, and there is no "count of rows".

The model work has a sixth cause of its own:

6. **Classical models leave nothing behind.** A decision tree, random forest or logistic regression is a generated script that prints its test results and ends. No model is kept and no per-row scores are reported. ROC-AUC, train-against-validation comparison, SHAP and tuning all need one or both.

What you get:

- **A grid that behaves like Excel and Power Query.** Double-click a header to rename, double-click a cell to edit that cell, a caret on every header with sort, filters and the full list of values (rename `Male` to `M` right there), right-click menus, and ribbon tools that act on the column you selected.
- **Tools you can use without guessing.** Every tool gets a purpose-built form: only the settings that apply, pickers fed from your data, Select all / Clear on every column list (in PrepFlow too), and a line that says what will happen ("Removes 11 rows") before you press OK.
- **About 105 more formula functions** on top of today's 32, including `DIVIDE`, `MULTIPLY`, `DISTINCTCOUNT`, `COUNTIF`, `IF()`, `SWITCH` and date functions.
- **Real measures** that recalculate for each bar, slice and filter, created from the Transform window or a dashboard, saved with the dataset.
- **Bins and groups** as fields, sorted in number order.
- **Number formats everywhere**: percentage, currency (symbol picker), decimals, K/M/B, on every visual including the card.
- **Yes/No columns that work** as a category, as a count, and in PrepFlow's encoders.
- **Versions you can read**: every version says which one it came from, and restoring an old one makes a new version so history stays a straight line.
- **One place to split data**, with stratified splitting that works on a table and explains itself.
- **A Compare models page made for you** with the M1 and M2 charts, ROC curves and confusion matrices.
- **Explanations**: permutation importance and SHAP for every model type.
- **Tuning**: grid, random and Bayesian search with early stopping, and Optuna where it can run.

Answers to the direct questions:

| Question                                                                                               | Answer                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can we do exercise E2 (tenure bins by churn)?                                                          | **Not today.** Four pieces are missing: bins by size, a count-of-customers value, a churn-rate measure that recalculates per bin, and bins sorted in number order. [§4.10](#410-exercise-e2-end-to-end) specifies each piece. E2 is an acceptance test.                                                                                                           |
| Why does the heatmap not take customerID, tenure, MonthlyCharges, TotalCharges, ChurnBinary in Values? | The heatmap here is a cross-table: it needs one field in Rows, one in Columns and **one** value. With only values and no Rows or Columns it draws nothing. `customerID` is text, so the Values well refuses it. P3 adds a correlation heatmap ([§4.9](#49-visual-fixes)).                                                                                         |
| Do we make M1 (precision / recall / F1 by model) and M2 (train vs validation ROC-AUC) automatically?   | **No.** Precision, recall and F1 are computed on test or validation rows and shown as numbers. There is no chart across models and no ROC-AUC. Neural-network runs do chart loss and accuracy for train against validation per epoch; nothing else is measured on train rows. [§4.13](#413-model-comparison-m1-and-m2).                                           |
| Can we do SHAP, grid search, Optuna?                                                                   | **None of them exist today.** SHAP and grid / random / Bayesian search are built in JavaScript and run in the browser with no install ([§4.14](#414-explain-shap), [§4.15](#415-tune-grid-random-bayesian-and-optuna)). Optuna is added as a second engine if it installs in the in-browser Python runtime, and on a remote Jupyter kernel when one is connected. |

Order: **P0** reproduce → **P1** saved data and versions → **P2** grid, forms and tool audit → **P3** formulas, measures and visuals (includes E2) → **P4** more tools → **P5** splits → **P6** model comparison → **P7** explain → **P8** tune. P2 and P3 do not depend on each other. P6 to P8 start after P1 to P5 (decided, [D9](#8-decisions)).

## 2. Your points, and where each is handled

| #       | You reported                                                                          | Cause                                                                                                    | Design                                                               | Phase          |
| ------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | -------------- |
| 1       | Can't double-click a column name or a value to edit it                                | The grid has no editing at all                                                                           | [§4.1](#41-the-grid)                                                 | P2             |
| 2       | Data type opens a box containing `{}`                                                 | The setting has no control in the generic form; the real form is wired to PrepFlow only                  | [§4.2](#42-one-form-system-for-every-tool), [§4.3](#43-tool-by-tool) | P2             |
| 3       | No Select all / Unselect all on column lists (Transform and PrepFlow)                 | The shared column picker has no bulk controls                                                            | [§4.2](#42-one-form-system-for-every-tool)                           | P2, first item |
| 4       | Format shows the currency box when currency isn't chosen; symbol should be a dropdown | The form cannot hide a setting based on another                                                          | [§4.3](#43-tool-by-tool), [§4.7](#47-one-format-model)               | P2             |
| 5       | Add all formulas (COUNT, DISTINCTCOUNT, DIVIDE, MULTIPLY…)                            | 32 functions today, no dates, no conditional counts                                                      | [§4.5](#45-formulas)                                                 | P3             |
| 6       | Make every tool easy                                                                  | Same as 2                                                                                                | [§4.3](#43-tool-by-tool)                                             | P2             |
| 7       | Header caret with distinct values, and edit a value from there                        | The Transform grid has no header menu                                                                    | [§4.1](#41-the-grid)                                                 | P2             |
| 8       | Add what people know from Excel, Power BI, Tableau                                    |                                                                                                          | [§4.4](#44-new-tools)                                                | P4             |
| 9       | Format as percentage didn't work; check that whole area                               | In Transform it changes nothing on screen and nothing is saved ([§3.3](#33-format))                      | [§4.7](#47-one-format-model)                                         | P1, P3         |
| 10      | Check the tools' code, not only the screens                                           | Defects found so far in [§3.8](#38-defects-in-individual-tools); the rest in the audit                   | [§6](#6-testing)                                                     | P2             |
| 11      | Custom measures usable in visuals                                                     | No measure concept in dashboards ([§3.4](#34-measures-and-the-1869k-card))                               | [§4.6](#46-measures)                                                 | P3             |
| 12      | Rollback v3 → v2, then v4: what happened?                                             | It worked as coded, but the screen hides it, and two real faults sit next to it ([§3.6](#36-versions))   | [§4.11](#411-versions)                                               | P1             |
| 13      | Boolean columns don't work in a column chart                                          | Values wells take numbers only; `Yes` becomes 0                                                          | [§4.8](#48-true--false-columns), [§4.9](#49-visual-fixes)            | P3             |
| 14      | Card and other visuals should offer percentage, currency                              | The card ignores format settings; percentage doesn't exist in visuals                                    | [§4.7](#47-one-format-model)                                         | P3             |
| 15      | Booleans can be categorical                                                           | PrepFlow's seven category encoders accept text columns only                                              | [§4.8](#48-true--false-columns)                                      | P3             |
| 16      | Splitting exists in PrepFlow and Data Hub; remove from PrepFlow                       | They are different things today: files vs rows ([§3.7](#37-splits))                                      | [§4.12](#412-splits)                                                 | P5             |
| 17      | Stratified: what is it saying?                                                        | It only works on image annotations and says so in jargon                                                 | [§4.12](#412-splits)                                                 | P5             |
| E2      | Tenure bins by churn can't be built                                                   | No bins, no row count, no per-group measure, text sort order                                             | [§4.10](#410-exercise-e2-end-to-end)                                 | P3             |
| Heatmap | Several fields in Values draws nothing                                                | Cross-table only; no correlation mode                                                                    | [§4.9](#49-visual-fixes)                                             | P3             |
| M1, M2  | Model comparison charts aren't made                                                   | No scores, no per-split metrics, no results table ([§3.9](#39-models-training-scoring-and-what-is-kept)) | [§4.13](#413-model-comparison-m1-and-m2)                             | P6             |
| SHAP    | Not available                                                                         | No saved classical model to explain                                                                      | [§4.14](#414-explain-shap)                                           | P7             |
| Tuning  | No grid search or Optuna                                                              | No search of any kind                                                                                    | [§4.15](#415-tune-grid-random-bayesian-and-optuna)                   | P8             |

## 3. Findings

### 3.1 Forms

Every Transform tool is drawn by [ParamsForm.tsx](components/studio/PrepFlowPanel/ParamsForm.tsx), which loops over the transform's `paramsSchema` and picks a control by field type.

- It has no way to hide a field. Format therefore shows currency symbol, percentage, date format and time format together, whatever is selected.
- A field type it does not know becomes a plain text box. Data type's `columns` setting is declared as text with the label "Column cast specs (edit via node panel)" ([castType.ts](lib/ml/preprocessing/transforms/structural/castType.ts)). Join's renames and Append's column mappings are text boxes holding JSON for the same reason.
- Options are shown as internal ids: `float64`, `keep_original`, `equiwidth`, `fixedPositions`.
- Each field's `description` exists in the schema and is never displayed.
- Many tools define a check for missing settings (`validateParams`, for example "Pick a column."). The Transform window never runs it. A missing setting shows up as a failed step, or as a step that quietly does nothing.
- Clicking a ribbon button adds an empty step at once, before you have chosen anything. The step is titled with the internal id (your screenshots: "STEP EDITOR · CAST-TYPE").
- Hand-built forms for Data type, Join, Append and Replace values exist in [nodeForms/](components/studio/PrepFlowPanel/canvas/nodeForms/) and are registered only in PrepFlow's [NodeConfigPanel.tsx](components/studio/PrepFlowPanel/canvas/NodeConfigPanel.tsx). The Transform window's [StepInspector.tsx](components/studio/datahub/transform/StepInspector.tsx) never uses them.

### 3.2 Grid

[DataGrid.tsx](components/studio/grid/DataGrid.tsx) renders cells and headers as plain text. It accepts a `columnMenu` slot, and [TransformWindow.tsx](components/studio/datahub/transform/TransformWindow.tsx) does not fill it. PrepFlow's [ColumnHeaderDropdown.tsx](components/studio/PrepFlowPanel/ColumnHeaderDropdown.tsx) already lists distinct values with counts, a search box, Select all, filtering, and merging several values into one. It lacks sorting, type-specific filters, blanks, and renaming a single value. The Transform session has no undo or redo.

### 3.3 Format

The Format tool does not change values. It writes a format note into the preview table's `metadata.columnFormats` ([formatColumn.ts](lib/ml/preprocessing/transforms/structural/formatColumn.ts)). Then:

1. **Nothing shows.** Only [PrepFlowGrid.tsx](components/studio/PrepFlowPanel/PrepFlowGrid.tsx) reads that note. The Transform window's grid does not.
2. **Nothing is saved.** Apply writes the rows to a file; the note is dropped. Dashboards never see it.
3. **It slows the recipe down.** A recipe runs as SQL in DuckDB when every step can be translated (any size, saved as Parquet); otherwise the whole recipe runs in JavaScript (2 million row limit, saved as CSV). Format has no SQL translation, so adding it forces the slow path for every step.
4. **Percentage assumes a fraction.** 0.42 shows as 42%, so a column holding 26.5 would show 2650%. The data model's formatter ([fieldFormat.ts](lib/dataHub/erd/fieldFormat.ts)) assumes the opposite. Dashboards have a third format setting with number and `$` only ([shared/format.ts](components/studio/dashboard/chartGenerators/shared/format.ts)).
5. **Dates can be a day off.** A date with no time, such as `2024-01-05`, is read as midnight UTC and printed in local time, so west of UTC it prints 4 January ([columnFormat.ts](lib/ml/preprocessing/columnFormat.ts)).

### 3.4 Measures and the 186.9K card

Two formula systems exist and neither gives a dashboard a measure.

- **Calculated fields** ([calculatedFields.ts](components/studio/dashboard/calculatedFields.ts)), also used by Transform's Custom column. `SUM`, `AVG`, `COUNT`, `MEDIAN`, `STDEV`, `MIN`, `MAX` over a column are computed once over all rows, and the result is placed on every row. A visual then applies its own aggregation, Sum by default ([chartData.ts](components/studio/dashboard/chartData.ts)). A rate of 26.54 summed over 7,043 rows is 186.9K. The same formula on a chart by tenure would show the overall rate times the row count of each bar, not that bar's rate.
- **Data model measures** ([lib/dataHub/measures/](lib/dataHub/measures/), stored by [semanticModel.ts](lib/dataHub/erd/semanticModel.ts)). A second language (`SUM(orders.amount)`, `CALCULATE`) that compiles to DuckDB SQL. It gives one number for the whole table, is only shown on the data model screen, and dashboards do not read it.

Your column list shows the effect: `Total Customers`, `Churned Customers`, `Churn Rate`, `Churn Rate %` and `Avg Monthly Charges` are stored as columns holding the same number on all 7,043 rows.

### 3.5 Values, booleans and blanks in charts

- A column is a measure only if every value is a number ([Dashboard.tsx](components/studio/Dashboard.tsx), `detectColType`). Values wells accept measures only ([shelfConfig.ts](components/studio/dashboard/shelfConfig.ts)). So `Churn` (Yes/No) and `customerID` cannot be dropped on Values. Power BI would count them.
- If a Yes/No column is switched to a measure by hand, each value goes through `Number(value) || 0`, so every row becomes 0.
- There is no "count of rows" value and no Count distinct. The only way to count is the separate Count plot chart type.
- The same `Number(value) || 0` turns **blank cells into 0** before aggregating. Average, Min and Count are wrong on any column with gaps. `TotalCharges` has 11 blanks.
- Categories on an axis are sorted by name, as numbers only when every name is a number ([dataOps.ts](components/studio/dashboard/chartGenerators/shared/dataOps.ts)). Bin labels such as `6–12` are text, so `12–18` would come before `6–12`.
- The card ignores the unit and currency settings that ten of the 38 chart types honour, and its caption always reads "· 1 categories" ([card/render.ts](components/studio/dashboard/chartGenerators/card/render.ts)).
- A chart with missing fields shows one generic line ("Drag dimensions to Columns and measures to Rows") whatever the chart type needs.

### 3.6 Versions

What happened in your case, from [datasetStore.ts](lib/dataHub/store/datasetStore.ts):

- Rollback and Promote are the same action: they point "current" at an existing version. Nothing is deleted, so v3 still exists.
- A new version always takes the next number (v4) and records the version that was current as its parent (v2).
- So **v4 is v2 plus your new recipe, and v3 is an untouched side branch.** That is correct. The timeline draws v4, v3, v2, v1 on one straight line, so it reads as if v4 came from v3. The "compare base" tag on v2 is the screen comparing v4 with its parent, without saying so.

Two faults found next to it. Both need confirming in the browser (P0):

1. **A rollback does not reach the other screens.** `promoteVersion` updates the dataset record only. Dashboards, PrepFlow and Model Builder get their rows from a registry that refreshes on project-change notices ([StudioShell.tsx](components/studio/StudioShell.tsx)), and a rollback sends none. Those screens would keep showing v3's rows until something else changes.
2. **Transform may open on the wrong rows, on one route.** Opened from the older file workspace while its Overview tab is showing the full profile, the window reads the file object that workspace holds, but labels the session with the dataset's current version ([DataHub.tsx](components/studio/DataHub.tsx), `handleOpenTransformWindow`). If the two differ after a rollback, v4 is computed from other rows than the v2 it names as parent. Every other route reads the current version's stored file and is not affected.

Also: "Pin for training" is saved and displayed, and nothing reads it ([model/types.ts](lib/dataHub/model/types.ts) says so).

### 3.7 Splits

The two split features do different jobs today.

|                   | Data Hub → Structure → Splits                                                                                          | PrepFlow → Dataset Split                                                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Splits            | **files**                                                                                                              | **rows**                                                                                                                                          |
| Made for          | image folders                                                                                                          | tables                                                                                                                                            |
| On your churn CSV | one file, so "train · 1 · 100%"                                                                                        | adds a `split` column: train / val / test                                                                                                         |
| Stratified        | only from COCO annotation labels (image detection); otherwise disabled with "needs COCO category labels to balance on" | by the target column chosen in PrepFlow's toolbar, with no picker in the step                                                                     |
| Read by           | the manifest table and folder tags on the Structure screen itself; training does not read it                           | Model Builder's classical trainer and the Pipelines train, evaluate, fit-preprocessing and fine-tune steps, which look for a column named `split` |

So on a CSV the Data Hub screen offers nothing useful, and its hint ("Frames from the same scene can leak across splits…") is image wording shown for a table. Removing the PrepFlow step without first making Data Hub split rows would leave tables with no way to split.

One more thing to confirm: only the Pipelines "fit preprocessing" step fits on train rows. I found no sign that PrepFlow itself does, which would mean scalers and encoders learn from validation and test rows.

### 3.8 Defects in individual tools

From the 7 of 29 Transform tools read line by line (Data type, Format, Custom column, Split column, Remove duplicates, Filter rows, Pivot), plus Bin and the dashboard code. The audit in P2 covers the other 22.

| Tool                              | Defect                                                                                                                                                                                                                          | Code                                                                                                                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Data type                         | The untouched step holds the text `"{}"`, not an empty list, and reports `Column "0" not found`.                                                                                                                                | [castType.ts](lib/ml/preprocessing/transforms/structural/castType.ts)                                                                                                                       |
| Data type → true/false            | Only `true` and `1` count as true. `Yes`, `Y`, `TRUE`, `T` all become false with no warning. The SQL version has the same rule.                                                                                                 | castType.ts, [compileSql.ts](lib/dataHub/transform/compileSql.ts)                                                                                                                           |
| Any recipe on the JavaScript path | The result is saved as CSV and types are guessed again on reading. Text `00123` comes back as the number 123; a column changed to text can turn back into numbers. Pipeline steps that publish a table have the same behaviour. | [apply.ts](lib/dataHub/transform/apply.ts), [dataFrameToCsv.ts](lib/dataHub/transform/dataFrameToCsv.ts), [publishDataFrameAsVersion.ts](lib/pipelines/assets/publishDataFrameAsVersion.ts) |
| Filter rows                       | `>`, `<` and "between" treat an empty cell as 0 in the preview, and drop it in the SQL run. Preview and saved result disagree.                                                                                                  | [filterRows.ts](lib/ml/preprocessing/transforms/row/filterRows.ts), compileSql.ts                                                                                                           |
| Filter rows (value list)          | Picked values are stored joined by commas, so a value containing a comma cannot be filtered, and blanks cannot be picked.                                                                                                       | filterRows.ts, ColumnHeaderDropdown.tsx                                                                                                                                                     |
| Split column                      | "Result column names" is a picker of existing columns; a new name cannot be typed. "Fixed positions" has no input for the positions.                                                                                            | [splitColumn.ts](lib/ml/preprocessing/transforms/structural/splitColumn.ts)                                                                                                                 |
| Remove duplicates                 | The fuzzy option compares whole rows by edit distance, and above 2,000 distinct rows falls back to exact matching with only a log line.                                                                                         | [deduplicateRows.ts](lib/ml/preprocessing/transforms/cleaning/deduplicateRows.ts)                                                                                                           |
| Pivot                             | Values are forced to numbers, so pivoting text gives NaN. Row labels become text even for a number column.                                                                                                                      | [pivot.ts](lib/ml/preprocessing/transforms/structural/pivot.ts)                                                                                                                             |
| Bin (PrepFlow only)               | Number of bins only, no bin size. Overwrites the column. Labels are `bin_0`, `bin_1`. Skips numbers stored as text.                                                                                                             | [bin.ts](lib/ml/preprocessing/transforms/cleaning/bin.ts)                                                                                                                                   |
| Formulas                          | Dividing by zero gives 0, and text in arithmetic counts as 0, so wrong numbers appear silently. `IF(a, b, c)`, `SWITCH` and `FIND` are suggested by search but fail when used.                                                  | calculatedFields.ts, [catalog.ts](lib/formula/catalog.ts)                                                                                                                                   |
| Custom column                     | Has no SQL translation, so one formula forces the whole recipe onto the JavaScript path.                                                                                                                                        | compileSql.ts                                                                                                                                                                               |
| Category encoders (PrepFlow)      | One-hot, ordinal, frequency, target, WoE, hashing and rare grouping accept text columns only. A true/false column is skipped by "all columns" and flagged when picked.                                                          | `acceptedColumnTypes: ["string"]` in each                                                                                                                                                   |

### 3.9 Models: training, scoring and what is kept

|                         | Neural networks                                                                                                                                                                          | Classical models                                                                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which                   | Layers built in Model Builder                                                                                                                                                            | Linear and logistic regression, decision tree, random forest, AdaBoost, k-nearest neighbours, naive Bayes, SVM (plus k-means and density estimation, which have no target) |
| How they train          | A generated TensorFlow.js script in a worker ([tfCodeGenerator.ts](components/studio/builder/tfCodeGenerator.ts))                                                                        | A generated plain-JavaScript script in the same worker ([classicalCodeGenerator.ts](components/studio/builder/classicalCodeGenerator.ts))                                  |
| What is kept            | A saved model that can predict later ([modelArtifact.ts](lib/ml/modelArtifact.ts))                                                                                                       | **Nothing.** The script reports numbers and ends. The Pipelines step says so: "These algorithms produce no model artifact DLWAY can run afterwards".                       |
| Scores per row          | Yes: the model outputs a probability per class                                                                                                                                           | **Not reported.** Logistic regression computes test probabilities and discards them; the others report a confusion matrix only.                                            |
| Measured on train rows  | Loss and accuracy per epoch, charted against validation in Model Builder                                                                                                                 | Loss history for logistic regression only                                                                                                                                  |
| Measured after training | Pipelines "Evaluate model": precision, recall, F1, confusion matrix on **test or validation**, one at a time ([evaluateModelAdapter.ts](lib/pipelines/adapters/evaluateModelAdapter.ts)) | The same metrics on every row that is not train. Validation and test are lumped together in a Model Builder run.                                                           |
| Where results go        | An `evaluationRun` record per pipeline step. A run started in Model Builder leaves no record.                                                                                            | Same                                                                                                                                                                       |

Other facts that shape the design:

- Metrics are in [metrics.ts](lib/ml/metrics.ts): accuracy, per-class precision, recall, F1, confusion matrix; MAE, MSE, RMSE, R². No ROC-AUC, PR-AUC or log loss.
- Run comparison ([compare.ts](lib/pipelines/runs/compare.ts)) lists numbers side by side. No chart is produced.
- Tree models report their own feature importance. There is no SHAP, no permutation importance, and no search over settings of any kind.
- **Runs are not repeatable.** The classical scripts call `Math.random()` in ten places with no seed. Two runs of the same model give different numbers, which makes comparing tuning trials unfair.
- **One training at a time.** A pipeline step takes an exclusive lease on TensorFlow.js so two trainings do not fight over GPU memory ([tfjsLease.ts](lib/runtime/tfjsLease.ts)). Classical scripts use no tensors but run in that same worker and wait for the same lease.
- **Workers cannot share memory.** The page is not served with the headers that allow shared memory between workers, so each parallel worker needs its own copy of the data.
- A Python runtime (Pyodide 0.26.4) is shipped and can install pure-Python packages. Model Builder can also generate scikit-learn code for a remote Jupyter kernel ([pythonCodeGenerator.ts](components/studio/builder/pythonCodeGenerator.ts)).
- A project has one dashboard document with pages ([dashboard-store.ts](lib/dashboard-store.ts)). A generated page is added there.

## 4. Design

### 4.1 The grid

One grid component, used by the Transform window and PrepFlow. Every action below becomes a step in Applied steps, so removing the step undoes it. Repeating the same action on the same kind of thing extends the last step instead of adding another (three renames in a row are one "Renamed columns" step), as Power Query does.

**Header.** Left to right: a type icon, the name, a caret. Under it, a thin bar showing filled against empty cells.

| You do                       | What happens                                                                                                                                                                                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Double-click the name, or F2 | Rename in place. Enter saves.                                                                                                                                                                                                                           |
| Click the type icon          | List of types: Text, Whole number, Decimal number, True / False, Date, Date and time. Picking one applies it and says how many values could not convert.                                                                                                |
| Click the header             | Selects the column. Ctrl and Shift select several.                                                                                                                                                                                                      |
| Drag the header              | Moves the column.                                                                                                                                                                                                                                       |
| Drag the header's edge       | Resizes. Double-click the edge fits the content.                                                                                                                                                                                                        |
| Click the caret              | The menu below.                                                                                                                                                                                                                                         |
| Right-click                  | Remove, Remove other columns, Duplicate, Rename, Change type, Transform (lower, UPPER, Capitalize, Trim, Clean, Length), Replace values, Fill down / up, Split, Merge (with several selected), Group by, Unpivot / Unpivot other columns, Move, Freeze. |

**Caret menu.** The same shape as Excel's.

```
 Sort A → Z
 Sort Z → A
 ─────────────────────────────
 Clear filter from "gender"
 Text filters                ▸
 ─────────────────────────────
 [ Search values             ]
 ☑ (Select all)
 ☑ Female             3,488
 ☑ Male               3,555  ✎
 ☑ (Blanks)              12
 ─────────────────────────────
 All 3 values shown
                [ OK ] [ Cancel ]
```

- **Values and counts come from the whole table**, by one DuckDB query, not from the 10,000-row sample. Without that, rare values would be missing from the list. The 1,000 most common are shown; the search box queries the rest; a line states how many are hidden.
- **✎ renames a value everywhere.** Type `M`, press Enter, and a "Replaced values" step turns every `Male` into `M`. Tick several values and choose "Merge into…" to fold spelling variants into one. The existing similar-spelling grouping marks likely variants.
- **Filters follow the type.** Text: equals, does not equal, begins with, ends with, contains, does not contain, is empty, is not empty. Numbers: equals, greater than, less than, between, top 10, above average, below average. Dates: before, after, between, a year → month → day tree, and relative ranges (last 7 days, this month, this year).
- Sort labels follow the type too: Smallest → Largest, Oldest → Newest.
- A filtered column shows a funnel on its caret.

**Cells.** Decided ([D1](#8-decisions)): editing a cell changes **that one cell**, as in Excel. Changing every matching value is offered, never applied by itself.

| You do                                         | What happens                                                                                                                                               |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Double-click a cell, press F2, or start typing | Edit in place. Enter saves that one cell and moves down; Tab saves and moves right; Esc cancels.                                                           |
| After an edit                                  | A one-line hint under the grid: "Also change the other 3,554 `Male` in gender?" One click turns the edit into a Replaced values step for the whole column. |
| Delete                                         | Empties the selected cells.                                                                                                                                |
| Ctrl+V                                         | Pastes a block copied from Excel into the cells starting at the selection.                                                                                 |
| Right-click a cell                             | Copy; Filter → equals / does not equal / contains this value; **Replace this value everywhere…**                                                           |
| Drag over cells                                | Selects a range. The status bar shows Count, Sum, Average, Min, Max of the selection.                                                                      |
| Ctrl+C                                         | Copies the selection as tab-separated text, ready to paste into Excel.                                                                                     |
| Arrow keys, Tab, Ctrl+arrows                   | Move, as in a spreadsheet.                                                                                                                                 |
| Ctrl+Z / Ctrl+Y                                | Undo / redo the last step change.                                                                                                                          |
| Ctrl+H                                         | Find and replace in the selected column, or all columns.                                                                                                   |

How single-cell edits are kept:

- They collect in one **Edited cells** step. The step lists each edit ("row 17 · gender: Male → M") with a remove button.
- An edited cell carries a corner mark. Hovering shows the original value.
- A value that does not fit the column's type is refused with the way out: "tenure holds whole numbers. Enter a number, or change the column to Text first."
- The preview shows 10,000 rows. To edit a row outside it, filter or search to bring it into view; the edit still applies to the full table on Apply.

How an edit finds its row again when the recipe replays, in order of preference:

1. **A key column**: the Schema editor's `id` role, or any column with no repeats at that step.
2. **The source row number.** Each row carries a hidden number from the version the recipe started on. It survives filters, sorts and every column tool, because those keep rows one-to-one with the source.
3. **Position**, only after a step that reshapes rows (Group by, Pivot, Unpivot, Append, a Join that adds rows, Split into rows). The step warns that the edit can land on another row if an earlier step changes. After Group by the group columns are a key, so rule 1 applies.

The step is a new transform, `edit-cells`. In SQL it is a `CASE` on the key for a few edits and a join against a small table for many, so cell edits do not push a recipe onto the slow path.

**Selection drives the ribbon.** With a column selected, a tool that needs nothing else applies at once (Remove duplicates, Trim, Sort). A tool that needs a choice opens already filled in for that column. With nothing selected, the tool opens its full form.

**Around the grid.** A status bar: "21 columns · 7,043 rows · preview of the first 10,000 rows". Applied steps: each step is named in words ("Changed type: TotalCharges → Decimal number"), can be renamed, reopened with a gear icon, deleted, deleted together with all later steps, and a new step can be inserted after any step.

### 4.2 One form system for every tool

Rules every tool form follows. PrepFlow gets them too, because both screens will share one set of form components.

1. **Settings first, step second.** Clicking a tool opens its settings with a live preview. The step is added on OK. Cancel leaves nothing behind.
2. **Show only what applies.** A setting appears when the choice above it makes it relevant.
3. **Plain names.** "Decimal number", not `float64`. The technical name is in the tooltip.
4. **Pick, don't type.** Columns, values and options are pickers fed from the data. Where a custom value makes sense, the picker also accepts typing.
5. **Every column list has Select all, Clear, Invert, a search box, a count ("5 of 21"), and shortcuts by type** (All text, All numbers, All dates).
6. **Say what will happen.** "Removes 11 rows." "Keeps 18 of 21 columns." A before → after example on real values.
7. **Start from context.** The selected column is filled in; types and new names are suggested.
8. **No JSON, no internal ids, anywhere.**
9. **Problems are shown beside the field, in words, with what to do.**
10. **One line of help per setting.**

How it is built:

| Change                                                   | Detail                                                                                                                                                                                                                                  |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Field schema ([types.ts](lib/ml/preprocessing/types.ts)) | Add `visibleWhen` (show this field when another has a given value), `options` with label and hint per value, `suggestions` for pickers that also accept typing, `help`, and an `advanced` flag that tucks a field under "More options". |
| New field types                                          | `castSpecs` (Data type table), `newColumnNames` (typed tags), `orderedColumns` (drag list), `numberList` (split positions), `columnPairs` (mappings).                                                                                   |
| Column picker                                            | One component with the bulk controls in rule 5. Replaces the chip list in ParamsForm and the lists in the four hand-built forms. This alone closes point 3 for both screens.                                                            |
| Hand-built forms                                         | Moved out of PrepFlow's folder into a shared one and registered once, so the Transform window and PrepFlow both use them.                                                                                                               |
| Step names                                               | Each transform gains `summarize(params)`, used for the step title and the dialog title.                                                                                                                                                 |
| Validation                                               | `validateParams` results shown beside the field, and OK disabled until they pass.                                                                                                                                                       |
| PrepFlow-only transforms                                 | 85 transforms are registered and 29 are on the Transform ribbon. The other 56 keep the generic form and gain rules 2, 3, 5, 9 and 10 through the schema. A pass adds `visibleWhen` and labels to each.                                  |

### 4.3 Tool by tool

Two examples in full, then every tool in a line.

```
 Change data type
 Column           Now             Change to           Can't convert
 customerID       Text            (no change)     ▾
 SeniorCitizen    Whole number    True / False    ▾   0
 TotalCharges     Text            Decimal number  ▾   11 values · show
 Churn            Text            True / False    ▾   0    Yes → true, No → false · edit

 If a value can't be converted:  ◉ Leave the cell empty  ○ Keep the original  ○ Stop with an error
 [ Detect types ]                                              [ Cancel ]  [ OK ]
```

```
 Format: MonthlyCharges
   General      │  Symbol     [ $  US dollar        ▾ ]   or type your own
   Number       │  Position   ◉ $1,234    ○ 1,234 $
 ▸ Currency     │  Decimals   [ 2 ]       ☑ 1,000 separator
   Percentage   │  Negative   ◉ -$1,234.00   ○ ($1,234.00)
   Date         │
   Time         │  29.85   → $29.85
   True / False │  1889.5  → $1,889.50
   Text         │                                      [ Cancel ]  [ OK ]
```

| Tool                       | New form                                                                                                                                                                                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Choose columns             | Checklist of every column with the bulk controls. A switch: Keep ticked / Remove ticked. "Keeping 18 of 21."                                                                                                                                                             |
| Reorder columns            | Drag list with Move to start / end and Sort A → Z. Dragging headers in the grid does the same.                                                                                                                                                                           |
| Rename                     | A table of every column: current name, new name. Type only where you want a change. Duplicate and empty names are flagged.                                                                                                                                               |
| Data type                  | Above. True / False shows which values map to true and false and lets you edit the pairs. Dates show the detected pattern with a picker.                                                                                                                                 |
| Filter rows                | Rows of column, condition, value. Conditions in words and by type. The value box offers the column's own values. Match all / Match any. Keep / Remove matching rows. "Keeps 5,174 of 7,043 rows."                                                                        |
| Remove duplicates          | Compare: All columns, or Only these (checklist). Keep: first / last. A switch "Also treat near-identical text as duplicates" that reveals how many characters may differ. "Removes 0 rows."                                                                              |
| Remove missing             | "Remove a row when: any chosen column is empty / all are empty." Checklist with each column's empty count ("TotalCharges · 11 empty"). "Removes 11 rows."                                                                                                                |
| Remove empty               | Empty rows / empty columns / both. The threshold sits under More options.                                                                                                                                                                                                |
| Sort rows                  | "Sort by [column] [direction]", "+ Then by", drag to reorder.                                                                                                                                                                                                            |
| Group by                   | Group by [columns]. "+ Add calculation": Sum, Average, Count rows, Count distinct, Min, Max, Median, Std dev, First, Last of [column], named for you ("Sum of TotalCharges"). Option: keep all rows and add the totals as new columns.                                   |
| Join                       | PrepFlow's form: second table, matching columns suggested by name, join kind as a picture plus a sentence, "6,980 of 7,043 rows match".                                                                                                                                  |
| Append                     | PrepFlow's form: tables, match by name or position, columns found in only one table listed.                                                                                                                                                                              |
| Trim                       | Text columns (all by default). Both ends / start / end. Options: collapse repeated spaces, remove non-printing characters.                                                                                                                                               |
| Change case                | lower, UPPER, Capitalize Each Word, Sentence case, with an example from the data.                                                                                                                                                                                        |
| Format                     | Above. Only the chosen category's settings show. Currency symbols: $, €, £, ¥, ₹, ₨, د.إ, ﷼, ₩, ₺, R$, CHF and more, plus your own. Percentage asks "Stored as 0.42 or as 42?" and guesses from the data.                                                                |
| Split column               | By delimiter (comma, semicolon, space, tab, colon, pipe, your own), by number of characters, by positions, or by pattern. At each / first / last occurrence. Into columns or into rows. New names suggested (`name.1`, `name.2`) and editable. Keep the original or not. |
| Merge columns              | Columns in drag order, separator picker, new name, remove originals or not.                                                                                                                                                                                              |
| Replace values             | Value list with counts. "Replace [x] with [y]", several at once. Whole cell or part of the text; match case or not. Similar spellings suggested.                                                                                                                         |
| Extract text               | First N characters, last N, a range, text before / after / between delimiters, length, digits only, letters only. Pattern (regex) under More options, with a tester.                                                                                                     |
| Custom column              | Name, formula editor, function browser, the first rows of the result. Says whether the formula is a column or a measure ([§4.6](#46-measures)).                                                                                                                          |
| Hash                       | Columns, and one sentence on what hashing does.                                                                                                                                                                                                                          |
| Clean names                | Style picker with before → after on your column names.                                                                                                                                                                                                                   |
| Drop constant              | Lists the columns that would go and why. Untick to keep one.                                                                                                                                                                                                             |
| First row as header        | Row number, preview. Adds the reverse: headers to first row.                                                                                                                                                                                                             |
| Unpivot                    | "Keep as they are" checklist, "Turn into rows" checklist with "all others", names for the two new columns.                                                                                                                                                               |
| Pivot                      | Rows from, new headers from (shows the distinct count, warns above 50), values from, summarise with Sum / Average / Count / Min / Max / First / Don't summarise.                                                                                                         |
| Not null, In range, Unique | Checklist. On failure: Stop with an error / Flag only. "0 rows break this rule now."                                                                                                                                                                                     |

### 4.4 New tools

What people expect from Power Query, Excel and Tableau and do not find here. Each is a transform with a form under the rules above.

| Ribbon tab | Tools                                                                                                                                                                                                                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home       | Keep top rows, Keep bottom rows, Keep a range, Remove top / bottom rows, Remove alternate rows, Keep duplicates only, Remove errors, Find and replace, Undo, Redo, Refresh preview.                                                                                                                                                |
| Transform  | Fill down, Fill up, Replace errors, Reverse rows, Count rows, Transpose, Headers as first row, Rounding (round, up, down), Standard maths on a column (add, multiply, divide, percentage of), Absolute value, Detect data types.                                                                                                   |
| Add column | Conditional column (an if / then / else builder with no formula), Index column, Duplicate column, Bin and Group values (built in P3 for E2, [§4.10](#410-exercise-e2-end-to-end)), Date parts (year, quarter, month, month name, week, weekday, day), Age and date difference, Rank, Running total, Percent of total, New measure. |
| View       | Column quality (filled / empty / invalid per column), Column distribution (a small chart of distinct values under each header), Freeze columns, Show whitespace.                                                                                                                                                                   |
| Later      | Column from examples (Excel's Flash Fill): type the result you want for two or three rows and the tool works out the rule.                                                                                                                                                                                                         |

### 4.5 Formulas

One language for calculated columns and measures. Columns are written `[Column]`. A leading `=` is accepted, as people type it from habit.

| Group                          | Today                                                                                            | Added                                                                                                                                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Maths                          | ABS, ROUND, FLOOR, CEIL, SQRT, POWER, EXP, LN, SIGN, MIN, MAX                                    | ADD, SUBTRACT, MULTIPLY, DIVIDE(a, b, [if zero]), MOD, QUOTIENT, INT, TRUNC, ROUNDUP, ROUNDDOWN, MROUND, LOG(n, [base]), LOG10, LOG2, PI, RAND, RANDBETWEEN, SIN, COS, TAN, CLAMP                                                            |
| Text                           | LEN, UPPER, LOWER, TRIM, LEFT, RIGHT, SUBSTRING, REPLACE, CONCAT, CONTAINS, STARTSWITH, ENDSWITH | PROPER, CLEAN, TEXT(value, format), VALUE, FIND, SEARCH, TEXTBEFORE, TEXTAFTER, TEXTBETWEEN, SPLIT(text, delimiter, n), TEXTJOIN, REPT, PADLEFT, PADRIGHT, EXACT, REGEXMATCH, REGEXEXTRACT, REGEXREPLACE                                     |
| Logic                          | IF … THEN … ELSE … END, IIF, ISNULL, IFNULL, COALESCE, and / or / not                            | IF(condition, a, b), IFS, SWITCH, AND(), OR(), NOT(), XOR, IFERROR, ISBLANK, ISNUMBER, ISTEXT, IN(value, a, b, …), BETWEEN, BLANK()                                                                                                          |
| Date and time                  | none                                                                                             | TODAY, NOW, DATE, YEAR, QUARTER, MONTH, MONTHNAME, WEEKNUM, WEEKDAY, DAYNAME, DAY, HOUR, MINUTE, SECOND, DATEDIFF, DATEADD, EOMONTH, DATETRUNC, DATEVALUE                                                                                    |
| Whole column                   | SUM, AVG, COUNT, MEDIAN, STDEV, MIN, MAX                                                         | COUNTROWS, COUNTA, COUNTBLANK, DISTINCTCOUNT, MODE, STDEVP, VAR, VARP, PERCENTILE, QUARTILE, PRODUCT, FIRST, LAST, CORREL                                                                                                                    |
| Whole column, with a condition | none                                                                                             | SUMIF, COUNTIF, AVERAGEIF, MINIF, MAXIF. The condition is any expression, so several conditions are joined with AND.                                                                                                                         |
| Across rows                    | none                                                                                             | RANK, PERCENTRANK, NTILE, RUNNINGTOTAL, PERCENTOFTOTAL, MOVINGAVERAGE, PREVIOUS, NEXT, ROWNUMBER, ZSCORE, BIN(value, size). An aggregate followed by `OVER ([column])` gives the value per group: `AVG([MonthlyCharges]) OVER ([Contract])`. |
| Measures only                  | none                                                                                             | CALCULATE(measure, condition, …), ALL([column], …), ALLEXCEPT, and other measures by name.                                                                                                                                                   |

Other names are accepted for the common ones: AVERAGE, MEAN, COUNTD, NUNIQUE, MULTIPLE, CEILING, MID, LENGTH, CONCATENATE.

Behaviour changes, decided ([D4](#8-decisions)):

- Dividing by zero gives an empty cell, not 0. `DIVIDE(a, b, 0)` gives 0 when that is what you want.
- Text that is not a number gives an empty cell in arithmetic, not 0, and the editor reports "312 rows could not be calculated".
- Empty cells are left out of averages and counts.
- A dashboard whose numbers change because of this shows a notice the first time it opens, listing the visuals affected.
- Errors name the place and the fix: "COUNTIF needs a condition, like COUNTIF([Churn] = "Yes")".

Each function gets five things: an entry in the catalogue (which drives suggestions, the signature hint and the Formulas window), a JavaScript implementation, a DuckDB SQL translation where one exists, a pandas translation for the code drawer, and tests. The SQL translation lets a Custom column step run in DuckDB, which removes the 2 million row limit that any formula causes today. The existing test that keeps the catalogue and the engine in step is extended to cover all five.

The parser and evaluator move out of the dashboard folder into `lib/formula/`, since the Transform window, dashboards, the data model screen and the SQL compiler all use them.

### 4.6 Measures

**What a measure is.** A named formula that gives one number for whichever rows are in view: the whole table on a card, one tenure bin on a column chart, what is left after a slicer. A calculated column gives a value per row.

**Telling them apart.** A formula built from whole-column functions (`SUM`, `COUNT`, `DISTINCTCOUNT`, `COUNTIF`, …) is a measure. A formula that reads the current row is a column. The editor states which one you are writing and why. When you write a measure-shaped formula in Custom column, it says: "This gives the same number on every row. Save it as a measure instead?"

**Where you make one.**

- Transform window → Add column → **New measure**. A measure is not a step, since it changes no rows. It appears in a Measures list in the left rail with its value on the preview.
- Dashboard → field list → **+**. The existing calculated field editor gains the measure case.
- Data model screen: the same list.

**Where it is kept.** On the dataset, beside constraints and ML roles, so every dashboard using the dataset sees it and it travels in a `.dlway` bundle. It is checked against the current version's columns; if a column it needs is gone, it is shown as broken with the reason.

**How it is worked out.** For each group a visual draws, the formula runs on that group's rows after filters and slicers. A measure is never aggregated again, so its field has no Sum / Average picker; it has a format picker instead. `ALL()` reads the rows before filters, for shares of a total. The code change is specified in [§4.10](#410-exercise-e2-end-to-end).

**Examples from your exercise.**

```
Total Customers   = DISTINCTCOUNT([customerID])
Churned Customers = COUNTIF([Churn] = "Yes")
Churn Rate        = DIVIDE([Churned Customers], [Total Customers])        format: percentage
Share of Customers = DIVIDE([Total Customers], CALCULATE([Total Customers], ALL()))
```

**What happens to what exists.**

- A dashboard calculated field that uses whole-column functions is treated as a measure from then on. Your Churn Rate % card shows 26.5 with no change on your side.
- Measure-shaped columns already saved into a dataset (your `Total Customers`, `Churn Rate` and the others) stay as columns. Profile offers "Convert to measure" on a column with one value on every row.
- Data model measures keep working. The parser also accepts their `table.column` spelling, and `Table[Column]`.

**Quick measures.** Right-click a field → New quick measure: percent of total, running total, difference from previous, rank, average per category. It writes the formula for you.

### 4.7 One format model

One format description replaces the three that exist (PrepFlow's column format, the data model's field format, the dashboard's unit and currency setting).

| Setting         | Choices                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| Category        | General, Number, Currency, Percentage, Scientific, Date, Time, Date and time, True / False, Text       |
| Decimals        | 0 to 10                                                                                                |
| 1,000 separator | on / off                                                                                               |
| Currency        | symbol from a list or typed; before or after the number                                                |
| Percentage      | stored as a fraction (0.42) or already a percentage (42); guessed from the data, shown with an example |
| Units           | none, auto, K, M, B                                                                                    |
| Negative        | -1,234 or (1,234)                                                                                      |
| Prefix / suffix | free text, such as "months"                                                                            |
| Date and time   | presets with examples, or a custom pattern                                                             |
| True / False    | Yes / No, True / False, 1 / 0, or two labels of your own                                               |

Where a format comes from, first match wins: the setting on the field in a visual → the measure's own format → the column's format on the dataset → a default for the type.

- **Column formats are saved with the dataset version**, so the Transform grid, Profile, PrepFlow and dashboards all read the same one. Format stays a recipe step so it replays in templates, gets a pass-through SQL translation so it no longer slows the recipe, and is written to the new version on Apply.
- **Every visual formats through one function.** Charts here are generated code running in a sandboxed frame, so the formatter is emitted into that code once and used by all 38 chart types for labels, axes, tooltips and totals. Each field in a Values well gets a Format button.
- Date-only values are formatted without a time zone shift.

### 4.8 True / false columns

One rule: a true/false column is a category with two values that can also be counted.

| Where                    | Behaviour                                                                                                                                                                    |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Detection                | Real booleans, and text or number columns whose values are one pair of: true/false, yes/no, y/n, t/f, 1/0, on/off. One shared helper, used by Profile, Data type and charts. |
| Display                  | The source wording is kept: Yes / No stays Yes / No. Changed per column in Format.                                                                                           |
| As a category in a chart | Axis, legend, slicer: two entries in a fixed order (No, Yes) with fixed colours.                                                                                             |
| As a value in a chart    | Count of Yes (default), % Yes, Count of No.                                                                                                                                  |
| Formulas                 | `[Churn] = "Yes"` and `[Churn] = TRUE` both work. In arithmetic true is 1.                                                                                                   |
| PrepFlow                 | The seven category encoders accept true/false columns. "All categorical columns" means text and true/false.                                                                  |
| Splits and models        | Can be the column to balance on, and the target. The rarer value is the positive class by default (Churn = Yes).                                                             |
| Data type → True / False | Recognises all the pairs above, shows the mapping, and counts values that fit neither.                                                                                       |

### 4.9 Visual fixes

| Fix                        | Detail                                                                                                                                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Any field can be a value   | Text and date fields dropped on a Values well default to Count, with Count distinct available. Numbers keep Sum.                                                                                                                                                                                  |
| Count of rows              | A built-in "Number of rows" value in every field list.                                                                                                                                                                                                                                            |
| Blanks are not zero        | Empty cells are left out of Sum, Average, Min, Max, Median and Count.                                                                                                                                                                                                                             |
| Card                       | Honours the format, drops the "1 categories" caption, shows the measure name.                                                                                                                                                                                                                     |
| Correlation heatmap        | Drop two or more numeric fields into Values with nothing in Rows or Columns and the heatmap shows their correlation matrix, using [correlations.ts](lib/dataHub/profile/correlations.ts). True/false fields count as 1 / 0. A text field such as `customerID` is left out with a note saying why. |
| A column can have an order | A column's values can carry a defined order: bin labels by their lower bound, month and weekday names by the calendar, or a list you arrange (Low, Medium, High). Axis sorting uses it, and a column that has one sorts by it by default.                                                         |
| Bins and groups            | [§4.10](#410-exercise-e2-end-to-end).                                                                                                                                                                                                                                                             |
| Empty states               | Each chart type says what it still needs: "Heatmap needs a field in Rows and one in Columns, or two or more numbers in Values."                                                                                                                                                                   |

### 4.10 Exercise E2, end to end

The exercise, step by step, and what each step needs.

| E2 step in Power BI                                 | In DLWAY after P3                                                                    | Built for it                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Right-click `tenure` → New group → Bin, size 6      | Field list → right-click `tenure` → New group → Bin size 6. Creates `tenure (bins)`. | A. Bins                                                       |
| Clustered column chart, X = `tenure (bins)`         | Columns well                                                                         | A                                                             |
| Y = `[Total Customers]`                             | Rows well: the built-in "Number of rows", or the measure `Total Customers`           | B. Count, C. Measures per group                               |
| Legend = `Churn`                                    | Colour well                                                                          | C, and the true/false rule of [§4.8](#48-true--false-columns) |
| Sort X by tenure ascending                          | Already in that order                                                                | D. Order                                                      |
| Data labels on                                      | Exists (Show labels)                                                                 | Labels use the field's format                                 |
| Title "Tenure Distribution by Churn Status"         | Exists                                                                               | Nothing                                                       |
| Line chart, X = `tenure (bins)`, Y = `[Churn Rate]` | Line chart with the measure `Churn Rate`                                             | C, and percentage format                                      |

**A. Bins and groups.**

- A bin or group is a field defined on the dataset, beside measures, so every dashboard and Profile see it.
- Definition of a bin: source column, by **size** or by **number of bins**, an optional start value, and a label style.
- Definition of a group: source column, a list of labels each holding picked values, and what to do with the rest (keep as they are, or one "Other" label).
- Bin by size: the bin of a value is `floor((value − start) / size)`. Start is 0 when the column has no negative values, otherwise the nearest multiple of the size below the minimum. Empty cells form a "(Blank)" bin, drawn last.
- Bin by count: equal widths between the column's minimum and maximum. Minimum and maximum come from the whole column, not from the filtered rows, so bins do not move when a slicer changes.
- Labels: for a whole-number column, `0–5`, `6–11`, `12–17`. For decimals, `0 to <6`. A second style shows only the start value (`0`, `6`, `12`), as Power BI does.
- Dialog: size or count, start, label style, and a small histogram of the result that updates as you type.
- The same definition is available in the Transform window as **Add column → Bin**, where it writes a real column. The existing Bin transform is extended (size mode, new column instead of overwrite, readable labels, numbers stored as text) and gets a SQL translation.

**B. Count of customers.** Two routes, both from [§4.9](#49-visual-fixes) and [§4.6](#46-measures): the built-in "Number of rows", and `Total Customers = DISTINCTCOUNT([customerID])`. Dropping `customerID` itself on Values gives "Count of customerID" with a Count distinct option.

**C. Measures worked out per group.** [chartData.ts](components/studio/dashboard/chartData.ts) aggregates in four places. All four change to one function that takes a field and the rows of one cell:

| Place in `computeWidgetChartData`              | Today                                      | After                                                                |
| ---------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------- |
| No category (card, KPI, gauge)                 | Sums every row's value                     | Measure runs once on the filtered rows                               |
| Category × colour (the clustered column in E2) | Collects numbers per cell, then aggregates | Collects row positions per cell, then runs the measure on those rows |
| Category only (the line chart in E2)           | Same, per category                         | Same, per category                                                   |
| Scatter and bubble level of detail             | Same, per mark                             | Same, per mark                                                       |

- For a plain column the function aggregates as now, minus blanks. For a measure it runs the formula with that cell's rows as the table. Each whole-column function is computed once per cell and cached.
- A measure that names another measure is resolved by name. A loop is reported ("Churn Rate refers to itself through Churned Customers").
- `ALL()` gets the rows before filters.
- A total (a card, a table's total row) runs the measure on all the rows in view. It is not the sum of the group values, which would be wrong for a rate.
- Datasets not held in the browser (very large files, database tables) are aggregated by a streaming path that cannot run a formula per group. For those the measure is compiled into the `GROUP BY` query, using the SQL compiler the data model measures already have. Until that lands (P3g), a measure on such a dataset is shown disabled with the reason. It never shows a wrong number.

**D. Order.** Each category row carries an order key when its field has one (the bin's lower bound, a group's position in its list). The two sort functions in [dataOps.ts](components/studio/dashboard/chartGenerators/shared/dataOps.ts) use it for "sort axis" and for the legend. A field with an order is sorted by it unless you choose otherwise. A column written by Transform's Bin tool stores its label order with the dataset version, so it sorts correctly too.

**The numbers the test checks against** are computed from the fixture by plain SQL, outside the app: customers per bin and churn value, and churn rate per bin.

### 4.11 Versions

Decided ([D7](#8-decisions)): Rollback and Promote are replaced by **Restore as new version**.

| Change                                     | Detail                                                                                                                                                                                                                     |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Restore as new version                     | "Restore v2" creates v5 with v2's content, labelled "restored from v2". The newest version is always the current one and history is a straight line. It costs no storage: versions with the same files already share them. |
| The Rollback and Promote buttons           | Removed. Datasets whose current version is not their newest (yours is one) get a one-time notice offering to restore the current one as a new version.                                                                     |
| Every screen follows                       | Creating a version already notifies the app, so dashboards, PrepFlow and Model Builder reload. The pointer-move that sent no notice is gone.                                                                               |
| Transform always opens the current version | Both entry points read the current version's stored file. The top bar shows "based on v4".                                                                                                                                 |
| The timeline shows parentage               | Each version reads "v5 · restored from v2" or "v4 · from v2 · 3 steps". Older histories that branched are drawn as a branch.                                                                                               |
| Compare                                    | The default comparison is a version against its parent, labelled as such.                                                                                                                                                  |
| Pin for training                           | Until training reads it, the button says "recorded only, not used by training yet". Wiring it into Model Builder and Fine-Tune is a later item.                                                                            |

### 4.12 Splits

Data Hub → Structure → Splits becomes the one place. It looks at the dataset and shows the right screen.

- **Image and file datasets:** as today. The COCO wording moves into a tooltip and the tab says in words what each option needs.
- **Tables:** split rows.

| Option     | In words                                                                                                                                               | You choose                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Random     | Shuffle the rows and deal them out.                                                                                                                    | Percentages, seed                                                                                          |
| Stratified | Keep the same mix in every part. With 26.5% churners overall, train, validation and test each get about 26.5% churners. Use it when one class is rare. | The column to balance on. Defaults to the Schema editor's target. A number column is balanced by quartile. |
| Grouped    | Keep related rows together. All rows of one customer land in the same part, so the model is not tested on someone it trained on.                       | The grouping column                                                                                        |
| By time    | Oldest rows train, newest rows test. Use it when you predict the future.                                                                               | The date column                                                                                            |

The screen shows, per part, the row count and the balance of the chosen column as a small bar, so you can see the result before saving. Saving adds a `split` column as a new dataset version, which Model Builder and Pipelines already read. Lock test split stays: the rows in test are frozen while train and validation are redrawn.

The assignment is computed from a hash of the seed and the row key, as the file splits already are, so it is repeatable and runs in DuckDB on tables of any size.

PrepFlow: the Dataset Split step is removed from the palette. A graph that already contains it keeps running and shows a note pointing to Data Hub. The Pipelines "Split dataset" step stays, because a scheduled pipeline has to split inside the run ([D5](#8-decisions)). PrepFlow fits scalers and encoders on `split = train` rows when the column exists; P0 confirms what it does today.

### 4.13 Model comparison (M1 and M2)

Five things have to exist before the two charts can be drawn. They are built in this order.

**1. Classical models are saved** ([D10](#8-decisions)). Each supervised classical script hands back its fitted model as data, and one module turns that data into scores for any rows.

| Algorithm            | What is saved                                                  | The score it gives per row                                              |
| -------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Linear regression    | Weights and intercept                                          | The predicted number                                                    |
| Logistic regression  | Weights and intercept per class, threshold                     | Probability per class                                                   |
| Decision tree        | The tree, with class counts and row count at every node        | Class share at the leaf                                                 |
| Random forest        | Every tree, as above                                           | Average of the trees' leaf shares, or the mean prediction               |
| AdaBoost             | Each stump and its weight                                      | Weighted vote squashed to 0–1. A ranking score, not a true probability. |
| K-nearest neighbours | The training rows it compares against                          | Share of the neighbours' votes                                          |
| Naive Bayes          | Per-class statistics                                           | Probability per class                                                   |
| SVM                  | Weights (linear), or support vectors and coefficients (kernel) | Distance from the boundary. A ranking score.                            |

- Every saved model also records its feature columns in order, how each was read (number or category), the classes, the positive class, and the seed.
- The saved file uses the existing model format with a new kind, so the Pipelines Evaluate and Batch predict steps accept a classical model on their `model` input. "Train classical" then outputs a model as well as metrics.
- The scoring module is new TypeScript, separate from the scripts, which stay self-contained and readable. A test per algorithm trains the script on a fixture and requires the module's predictions to equal the script's exactly.
- Deployment refuses a classical model with the reason until the deployment plan covers it.

**2. Runs are repeatable, and the three parts stay separate.**

- The scripts take their randomness from a seeded generator the worker provides. The seed is stored with the run.
- When the `split` column has train, val and test, the scripts keep all three apart. Today everything that is not train is treated as test.

**3. New metrics** in [metrics.ts](lib/ml/metrics.ts), computed from scores:

| Metric                                | Notes                                                                                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| ROC-AUC                               | Two classes: from the ranking of scores, ties handled. More classes: each class against the rest, averaged plain and by class size. |
| ROC curve, PR curve                   | Points thinned to at most 200 per curve for drawing.                                                                                |
| PR-AUC                                | Average precision.                                                                                                                  |
| Log loss                              | Only for models that give true probabilities, so not for SVM and AdaBoost.                                                          |
| Precision, recall, F1 for two classes | At the model's threshold (0.5 unless set), for the positive class.                                                                  |

Reference values for the tests are produced once with scikit-learn and stored as fixtures. Nothing from Python runs in the app.

**4. Every model is scored on every part, and a record is kept.**

- One scoring routine takes a saved model and a dataset version and returns the metrics for train, validation and test separately. Neural networks go through the existing prediction worker; classical models through the new module.
- The Pipelines Evaluate step gains "Score on: train, validation, test" with all that exist ticked by default. Its old single-partition setting keeps working.
- A training run started in Model Builder now writes the same evaluation record a pipeline step does. Today it leaves none, so a model trained by hand could never appear in a comparison.
- The record holds: model, algorithm, dataset version, target, positive class, seed, and per part: the metrics above, the confusion matrix, and the curves.

**5. Results are a table any chart can read** ([D11](#8-decisions)). Three live, read-only tables are built from the evaluation records and offered to dashboards like any dataset. They are always current and create no dataset versions.

| Table           | One row per                | Columns                                                                                                |
| --------------- | -------------------------- | ------------------------------------------------------------------------------------------------------ |
| Model results   | model, part, class, metric | model, algorithm, trained at, dataset, target, split, class (a label, or "macro"), metric, value, rows |
| Model curves    | point on a curve           | model, split, class, curve (roc / pr), x, y, threshold                                                 |
| Model confusion | cell of a confusion matrix | model, split, actual, predicted, count                                                                 |

"Save a copy to Data Hub" freezes any of them as an ordinary dataset.

**The Compare models page.** Added to the project's dashboard the first time two models share a dataset and target, and refreshed after every run. Your own changes to it are kept; "Reset page" rebuilds it.

| Visual                                   | Chart type                   | Fields                                                                                                                                    |
| ---------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **M1** Precision, recall and F1 by model | Clustered column             | Columns = model; Colour = metric (precision, recall, F1); Rows = value. Filtered to split = validation, class = macro. Percentage format. |
| **M2** Train against validation ROC-AUC  | Clustered column             | Columns = model; Colour = split (train, validation); Rows = value where metric = ROC-AUC.                                                 |
| Overfitting table                        | Highlight table              | Rows = model; values = train AUC, validation AUC, gap. A gap above the threshold (0.05, adjustable) is marked "likely overfitting".       |
| All metrics                              | Matrix                       | Rows = model; Columns = metric; best value in each column highlighted.                                                                    |
| ROC curves                               | Line chart on a numeric axis | From Model curves: X = x, Y = y, Colour = model. The numeric-axis mode already used for research figures.                                 |
| Confusion matrix                         | Heatmap                      | From Model confusion: Rows = actual, Columns = predicted, Values = count, with a model slicer.                                            |
| Slicers                                  |                              | Dataset, target, split (validation / test).                                                                                               |

For regression targets the page shows RMSE, MAE and R² by model, and train against validation RMSE.

Where you reach it: a "Compare models" button in Model Builder's run panel and in a pipeline run's details, and the dashboard's page list. Model Builder's run panel also gets a Compare tab with the plain table, for a quick look without leaving.

Only models trained on the same dataset and target are compared. If two were scored on different versions of the dataset, the page says so beside them.

### 4.14 Explain: SHAP

**What SHAP gives.** For one row, how much each feature pushed the prediction up or down from the average prediction. Summed over many rows, which features matter most.

**Method by model.** The exact methods are fast and are used wherever the model's shape allows.

| Model                                           | Method                                                                                                                                                                   | Exact?                                  |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| Linear regression                               | Weight × (value − average value)                                                                                                                                         | Yes                                     |
| Logistic regression, naive Bayes                | The same, in log-odds                                                                                                                                                    | Yes, in log-odds                        |
| AdaBoost                                        | Each stump reads one feature, so its contribution is its vote minus its average vote                                                                                     | Yes, on the vote                        |
| Decision tree, random forest                    | Tree SHAP (the path-dependent algorithm), extended to the multi-way splits these trees use. Needs the row count at every node, which the saved model holds.              | Yes                                     |
| K-nearest neighbours, kernel SVM, anything else | Kernel SHAP: sample feature subsets, predict with the missing features filled from background rows, fit a weighted line                                                  | Approximate; improves with more samples |
| Neural networks                                 | Expected gradients: gradients of the output along the path from background rows to the row, in TensorFlow.js on the GPU. Kernel SHAP is offered as a slower cross-check. | Approximate, and labelled so            |

Permutation importance is offered for every model beside SHAP: shuffle one column, measure how much the validation metric drops, repeat five times and show the spread.

**What it explains.** The positive class's probability by default. Log-odds where a method is exact only there, stated on the chart.

**Encoded columns.** One-hot columns that came from one source column are shown as that column, their values added together. Which columns belong together is read from the fitted encoder steps saved with the model's preprocessing. The column lineage that exists today covers Transform recipes only, not PrepFlow, so it cannot be used for this yet.

**Cost.** Kernel SHAP needs many predictions: for 20 features, about 2,000 subsets per explained row, each predicted against every background row. So it runs on a sample, with three presets, and states the count and an estimate before it starts.

| Preset   | Rows explained | Background rows |
| -------- | -------------- | --------------- |
| Quick    | 50             | 20              |
| Standard | 200            | 50              |
| Thorough | 1,000          | 100             |

Background rows are chosen by clustering the train rows so a few rows stand for the whole. K-nearest neighbours predicts slowly, so its Thorough preset is disabled above 20,000 train rows with the reason.

**Running and keeping.** It runs as a job in the job centre, in a background worker, with progress and Cancel. The result is kept as an explanation record: model, dataset version, the rows explained, the base value, and the values. A fourth live table, "Feature impact" (model, feature, average impact), joins the three of [§4.13](#413-model-comparison-m1-and-m2), so importance can be charted across models.

**The Explain tab** in Model Builder's run panel:

| View                   | Shows                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Summary                | Features ranked by average impact, as bars                                                                                                                   |
| Beeswarm               | One dot per row and feature: position = impact, colour = the feature's value                                                                                 |
| Dependence             | One feature's value against its impact, coloured by a second feature                                                                                         |
| One row                | Pick a row; a waterfall from the average prediction to this row's prediction, feature by feature. A row outside the explained sample is computed on request. |
| Permutation importance | Bars with their spread                                                                                                                                       |

**Checks built into the tests.** For every method, the base value plus the row's values equals the model's prediction. Tree SHAP and Kernel SHAP are compared with the brute-force definition on models of at most ten features. A second set of fixtures comes from the Python `shap` library, produced once and stored.

**On a remote Jupyter kernel.** When a kernel is connected and the model was trained there with scikit-learn, the tab can call the Python `shap` library and read the values back. This is the last item of the phase.

### 4.15 Tune: grid, random, Bayesian and Optuna

**What can be tuned.** The settings a model already exposes. Their ranges, steps and choices are declared in [layerRegistry.ts](components/studio/builder/layerRegistry.ts), so the starting search ranges come from there.

| Model                    | Settings offered                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------------- |
| Logistic regression, SVM | Learning rate and regularisation (searched on a log scale), iterations, penalty or kernel, gamma, degree |
| Decision tree            | Max depth, min samples to split, criterion, algorithm, pruning                                           |
| Random forest            | Number of trees, max depth, min samples to split, max features, criterion                                |
| AdaBoost                 | Number of stumps                                                                                         |
| K-nearest neighbours     | K, distance metric, weighting                                                                            |
| Naive Bayes              | Variant, smoothing                                                                                       |
| Neural network           | Learning rate, batch size, epochs, units of each Dense layer, dropout rate, optimiser                    |

**Methods.**

| Method         | How it chooses the next settings                                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Grid           | Every combination of the values you list. The count is shown before starting.                                                                                                        |
| Random         | Random draws from the ranges, seeded.                                                                                                                                                |
| Bayesian (TPE) | After ten random trials, splits past trials into the better quarter and the rest, models each, and picks settings likely to be in the better group. This is Optuna's default method. |

**Stopping poor trials early.** A trial reports its validation score as it goes: per epoch for a network (already reported), every so many iterations or trees for the others (added). Two rules are offered: stop a trial that is below the median of earlier trials at the same point, or successive halving. A script cannot be interrupted from inside, so stopping means ending its worker.

**Scoring.**

- The metric: ROC-AUC, F1, accuracy or log loss for classification; RMSE, MAE or R² for regression.
- On the validation part, or by k-fold cross-validation over train and validation (5 folds by default, stratified for classification, grouped when the dataset has a group column).
- **The test part is never used for tuning.** When a study ends, the best settings are scored once on test and that number is shown separately.
- Every trial uses the same seed, the same folds and the same rows, so trials differ only in their settings.

**Running trials.**

- Classical models: a pool of plain workers that load no TensorFlow.js and take no GPU lease, so they run side by side. Pool size is the number of processor cores minus one, at most 8, and fewer when the data is large, because each worker holds its own copy.
- Neural networks: one at a time on the GPU, through the existing lease.
- A study runs as a job in the job centre. It can be paused and stopped. The study is saved after every trial, so it survives a reload and can be continued.

**The study record.** Model, dataset version, the search ranges, method, stopping rule, metric, and every trial: settings, score, intermediate scores, duration, seed, and whether it finished, was stopped early or failed.

**The Tune tab** in Model Builder's run panel:

| Part                    | Shows                                                                                                                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Set-up                  | A tick per setting with its range filled in from the model, method, number of trials or a time limit, metric, validation or cross-validation                                                                                                           |
| Progress                | Best score so far as a line over trials, and the count running / done / stopped early                                                                                                                                                                  |
| Trials                  | A sortable table of settings and scores                                                                                                                                                                                                                |
| Parallel coordinates    | One line per trial across the settings, coloured by score                                                                                                                                                                                              |
| Which settings mattered | Each setting's share of the variation in score                                                                                                                                                                                                         |
| Result                  | The best settings, the default settings' score beside them, the test score, and two buttons: **Apply best to the model** (writes the settings into the node, undoable) and **Train with best** (retrains on train and validation, and saves the model) |

**Optuna.**

1. A short test installs Optuna into the in-browser Python runtime. It is pure Python, and the runtime already installs such packages.
2. If it installs, "Optuna (Python)" appears as a fourth method for classical models. Model Builder's existing scikit-learn generator is extended to write an objective function over the same search ranges. scikit-learn ships with the in-browser runtime, so this runs with no install.
3. It tunes scikit-learn's version of the model, which is a different implementation from the in-browser one. The tab says so, and "Apply best" maps the settings back through the generator's own mapping.
4. On a connected remote Jupyter kernel the same code runs with no dependence on step 1.
5. If Optuna does not install in the browser, it is offered on a remote kernel only, and the built-in Bayesian method is the in-browser answer.

**In a pipeline.** A "Tune model" step runs a study unattended and outputs the best settings and the study. Last item of the phase.

## 5. Order of work

Sizes are rough: S is up to a day, M is several days, L is a week or more.

| Phase                              | Ships                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Points                                          | Size   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- | ------ |
| **P0** Reproduce                   | A synthetic churn table (7,043 rows, blanks in one numeric column, Yes/No columns, a 0/1 column, a `split` column). Browser checks of the items marked "to confirm": rollback reaching dashboards, which rows Transform opens after a rollback, type loss on the CSV path, the heatmap, a Yes/No field on Values, how PrepFlow fits. A failing test for each one that reproduces.                                                                                                                            |                                                 | S      |
| **P1** Saved data and versions     | One Parquet writer used by recipes and by pipeline steps, with types kept. Column formats and column order saved with the version and shown in the Transform grid. Percentage fixed. Restore as new version, Transform source, timeline.                                                                                                                                                                                                                                                                     | 9 (first half), 12                              | M      |
| **P2** Grid, forms, tool audit     | **a.** Form system and the column picker with Select all, in Transform and PrepFlow. **b.** Tools redesigned in ribbon order, Home tab first; each is audited and tested as it is redone. **c.** Grid: rename, type icon, caret menu, selection driving the ribbon, right-click menus. **d.** Cell editing: the Edited cells step, row identity, paste. **e.** Undo / redo, step names, keyboard.                                                                                                            | 1, 2, 3, 4, 6, 7, 10                            | L      |
| **P3** Formulas, measures, visuals | **a.** Blanks, any field as a value, Number of rows, true/false rule. **b.** Formula engine moved to `lib/formula/`; measure engine and the four aggregation sites; existing calculated fields carried over (fixes the 186.9K card). **c.** Formats in every visual. **d.** Functions, in the groups of [§4.5](#45-formulas). **e.** Bins, groups, column order, the Bin tool in Transform. **f.** Correlation heatmap, empty states. **g.** Formula → SQL, including measures on large and database tables. | 5, 9 (second half), 11, 13, 14, 15, E2, heatmap | L      |
| **P4** More tools                  | The list in [§4.4](#44-new-tools), Home and Add column first.                                                                                                                                                                                                                                                                                                                                                                                                                                                | 8                                               | M to L |
| **P5** Splits                      | Row splits for tables in Data Hub, the four options, the step removed from PrepFlow's palette.                                                                                                                                                                                                                                                                                                                                                                                                               | 16, 17                                          | M      |
| **P6** Model comparison            | **a.** Seeded scripts; train, validation and test kept apart. **b.** Saved classical models and the scoring module, with the equality tests. **c.** New metrics. **d.** Scoring on every part; evaluation records from Model Builder runs; the Evaluate step's new setting. **e.** The three live tables. **f.** The Compare models page and the Compare tab.                                                                                                                                                | M1, M2                                          | L      |
| **P7** Explain                     | **a.** Permutation importance and the exact methods for linear, logistic, naive Bayes and AdaBoost. **b.** Tree SHAP. **c.** Kernel SHAP and expected gradients, as a job. **d.** The Explain tab and the Feature impact table. **e.** Python `shap` on a remote kernel.                                                                                                                                                                                                                                     | SHAP                                            | L      |
| **P8** Tune                        | **a.** The worker pool, the trial runner, grid and random search. **b.** The study record and the Tune tab. **c.** Bayesian search and early stopping. **d.** Cross-validation. **e.** The Optuna test and route. **f.** The pipeline step.                                                                                                                                                                                                                                                                  | Grid search, Optuna                             | L      |

Dependencies: P1 before P2. P3 can run beside P2. P5 needs P2a and P3a. P6 needs P5 (the three parts) and P3 (formats, colour pivots with measures). P7 and P8 need P6b (saved models, seeds) and do not depend on each other.

## 6. Testing

**Per tool (the audit for point 10).** For each of the 29 Transform tools and each tool added in P4, one fixture with empty cells, numbers stored as text, duplicates, mixed case and non-English text, and these checks:

1. The JavaScript result equals the SQL result.
2. The preview equals the saved result.
3. Empty cells behave as the form says.
4. The form can set every parameter the code reads.
5. The generated pandas code matches.
6. A wrong setting produces a message beside the field.

**Forms.** A test renders the form of all 85 registered transforms and fails on: a text box holding JSON, an option shown as an internal id, a column list without the bulk controls, a field with no label.

**Formulas.** The catalogue test covers implementation, SQL and pandas for each function. Measures are tested per group, under filters, with `ALL()`, and with measures that name other measures.

**Cell edits.** An edit still lands on the same row after a filter or sort is added before it, with a key column and without. The SQL result equals the JavaScript result. A test guards that source row numbers follow file order.

**Models.**

| Area                   | Test                                                                                                                                                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Saved classical models | For each of the eight algorithms, the scoring module's predictions equal the script's own.                                                                                                                                                                                      |
| Repeatability          | The same seed gives the same metrics twice.                                                                                                                                                                                                                                     |
| Metrics                | ROC-AUC, PR-AUC and log loss equal the scikit-learn fixtures, including ties and a single-class part.                                                                                                                                                                           |
| SHAP                   | Base value plus values equals the prediction, for every method. Tree and Kernel SHAP equal brute force on small models. Values match the Python `shap` fixtures within a stated tolerance.                                                                                      |
| Tuning                 | Grid visits every combination once. With the same seed, Bayesian search beats random search on a known test function within the same number of trials. A stopped-early trial is recorded as such. A study continues after a reload. The test part is never read during a study. |

**In the browser,** with the headless Chromium recipe already used for this project:

| Script           | Passes when                                                                                                                                                                                                                               |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exercise E2      | Tenure bins of size 6, a clustered column chart of Total Customers by bin with Churn as the legend, bins in number order, data labels on, the title changed, and a line chart of Churn Rate by bin. Every value equals the SQL reference. |
| Edit one cell    | Double-click a gender cell, type `M`, Enter: one row changes. The hint offers the other 3,554.                                                                                                                                            |
| Rename a value   | Gender caret → `Male` → `M`: one step, 3,555 rows changed, and the count is the full table's.                                                                                                                                             |
| Percentage       | A column formatted as percentage shows in the Transform grid, is still formatted after Apply, and shows as a percentage on a card.                                                                                                        |
| Churn Rate card  | Shows 26.5%, not 186.9K.                                                                                                                                                                                                                  |
| Restore          | Restore v2 creates v5 with v2's rows, v5 is current, and a dashboard shows v2's rows.                                                                                                                                                     |
| Heatmap          | Four numeric fields and one true/false field in Values give a 5 × 5 correlation matrix.                                                                                                                                                   |
| Stratified split | Splitting on Churn gives the same Yes share in each part, within one percentage point.                                                                                                                                                    |
| Data type        | Yes / No → True / False converts every row. Text `00123` is still text after Apply.                                                                                                                                                       |
| Compare models   | Train a logistic regression, a random forest and a small network on the churn table. The Compare models page appears with M1 and M2, three models in each, and the values equal the evaluation records.                                   |
| Explain          | The waterfall for one row ends at that row's predicted probability.                                                                                                                                                                       |
| Tune             | A 20-trial study on the random forest finishes, the best validation AUC is at least the default's, and Apply best changes the node's settings.                                                                                            |

## 7. Risks

| Risk                                                                                                                                             | Handling                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The shared form change touches all 85 transforms, 56 of them PrepFlow-only.                                                                      | The form test above runs before and after. PrepFlow-only transforms change through the schema, not by hand.                                                                                                                    |
| Formula changes (÷ 0, text in maths, blanks no longer zero) change numbers on existing dashboards.                                               | Decided ([D4](#8-decisions)). A notice on an affected dashboard the first time it opens, listing which visuals changed.                                                                                                        |
| Single-cell edits are now the norm, and they depend on finding the row again.                                                                    | The three-level row identity of [§4.1](#41-the-grid), with a warning at the third level. Source row numbers rely on DuckDB reading a file in order, which holds in the single-threaded build we ship and is guarded by a test. |
| Many single-cell edits on a large table.                                                                                                         | Past a few hundred edits the step joins against a small table instead of growing a `CASE`.                                                                                                                                     |
| Measures per group on large in-browser tables are slow in JavaScript.                                                                            | Rows are indexed by group once and each aggregate is cached per group. The SQL route in P3g covers large tables.                                                                                                               |
| A column with millions of distinct values in the caret menu.                                                                                     | Always capped at 1,000 with a search that runs in DuckDB.                                                                                                                                                                      |
| Saving every recipe as Parquet means turning a JavaScript table into Parquet through DuckDB, which holds the table in memory twice for a moment. | The 2 million row limit on that path stays. Formula → SQL moves most recipes off that path.                                                                                                                                    |
| [DataHub.tsx](components/studio/DataHub.tsx) is over 3,500 lines with no tests; the Transform-source fix passes through it.                      | The change is confined to the two open-Transform handlers and covered by the Restore script.                                                                                                                                   |
| Pipelines, templates and saved PrepFlow graphs refer to the split step.                                                                          | The transform stays registered. Only the palette entry goes.                                                                                                                                                                   |
| Three existing format settings have to be read as one.                                                                                           | Old values are converted when read. Nothing is rewritten until the user changes a format.                                                                                                                                      |
| The scoring module and the training scripts are two implementations of each classical model's prediction.                                        | The equality test per algorithm. A script change that breaks it fails the build.                                                                                                                                               |
| A saved k-nearest-neighbours model contains its training rows and can be large.                                                                  | A size shown before saving, and a cap with the reason above it.                                                                                                                                                                |
| Kernel SHAP and tuning run for minutes in a browser tab.                                                                                         | Both are jobs with progress, Cancel and the existing leave-page guard. Studies are saved after each trial.                                                                                                                     |
| Each parallel tuning worker copies the data.                                                                                                     | The pool shrinks as the data grows; the tab states how many workers it will use and why.                                                                                                                                       |
| Tuning many trials against one validation part fits that part.                                                                                   | The single test score at the end, shown beside the validation score, and a warning when trials outnumber validation rows per class by a wide margin.                                                                           |
| Optuna or scikit-learn tune a different implementation than the in-browser model.                                                                | Said on the tab; the default method is the built-in one.                                                                                                                                                                       |
| Optuna may not install in the in-browser Python runtime.                                                                                         | The test in P8e decides. The fallback is stated in [§4.15](#415-tune-grid-random-bayesian-and-optuna).                                                                                                                         |

## 8. Decisions

**Decided on 11 October 2026.**

| #   | Decision                                                                                                                                                          |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Editing a cell changes **only that cell**. Changing every matching value in the column is an option offered after the edit, in the caret menu and on right-click. |
| D4  | Divide by zero and text in arithmetic give an empty cell, not 0. Blanks are left out of averages and counts.                                                      |
| D7  | Rollback and Promote are replaced by **Restore as new version**.                                                                                                  |
| D9  | The model work (P6, P7, P8) waits until P1 to P5 are done.                                                                                                        |

**Still open.** The plan is written as if each recommendation is accepted.

| #   | Decision                                                                                                                                                  | Recommendation                                                                                                       |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| D2  | Tools open their settings before adding a step, instead of adding an empty step at once.                                                                  | Yes.                                                                                                                 |
| D3  | One formula language (`[Column]`) for columns and measures, with measures saved on the dataset. The data model's `table.column` spelling stays accepted.  | Yes.                                                                                                                 |
| D5  | Splits: remove the step from PrepFlow's palette, keep the Pipelines step.                                                                                 | Yes. Pipelines need it to run unattended.                                                                            |
| D6  | True / false columns keep their source wording (Yes / No) by default.                                                                                     | Yes.                                                                                                                 |
| D8  | SHAP and tuning are built in JavaScript as the main route. Optuna is a second method where it can run; the Python `shap` library only on a remote kernel. | Yes. `shap` depends on compiled code the in-browser Python runtime is unlikely to have.                              |
| D10 | Classical models are saved, and the Pipelines "Train classical" step outputs a model as well as metrics.                                                  | Yes. SHAP, scoring on every part and "Train with best" all need it, and it also lets Batch predict use these models. |
| D11 | Model results are live tables built from the evaluation records, not dataset versions.                                                                    | Yes. They stay current and do not fill Data Hub with versions. "Save a copy" covers the frozen case.                 |

wew
ew

## 9. Out of scope

- Power Query's M language and full DAX. The formula language borrows their function names, not their syntax rules. Time-intelligence functions (year to date, same period last year) and filters that flow across table relationships are left for later.
- Excel's cell references (`A1`, `$B$2`) and cells outside a table.
- A drag-and-drop pivot table builder. Group by and Pivot cover the result.
- Macros and scripting inside the Transform window. The custom code step in PrepFlow stays where it is.
- Scheduling a recipe to rerun when its source changes. Pipelines do that.
- Deploying classical models. They are saved and can be scored and explained; packaging them is the deployment plan's subject.
- Tuning the shape of a network (adding or removing layers). Settings of existing layers only.
- SHAP for image and text models. Tabular models only.
- GPU training outside the browser, which has its own deferred plan.
