# Browser checks for the plan (transform_and_dashboard_plan.md §6)

One run drives a private headless Chromium through the plan's browser table, on the synthetic churn table (7,043 rows, `__tests__/helpers/churnFixture.ts`), and compares what the screen shows with numbers worked out in plain code from the same rows.

```
npm run dev -- -p 3010                                   # in another terminal (or any running dev server)
NODE_NO_WARNINGS=1 node scripts/qa/plan-section6.mjs      # every check
NODE_NO_WARNINGS=1 node scripts/qa/plan-section6.mjs --only=split,e2
```

| Environment   | Default                                                      | What                                              |
| ------------- | ------------------------------------------------------------ | ------------------------------------------------- |
| `BASE`        | `http://localhost:3010`                                      | The Studio's origin                               |
| `QA_TOOLS`    | `D:/dlway-qa-tools`                                          | A folder with `node_modules/playwright-core`      |
| `QA_CHROMIUM` | `%LOCALAPPDATA%/ms-playwright/chromium-1243/chrome-win64/chrome.exe` | The browser to drive                       |
| `QA_OUT`      | `%TEMP%/dlway-qa`                                            | Where screenshots go                              |

The login is answered locally (no real credentials), and each check starts a new project in browser storage. Exit code 0 means every check passed.

| Check          | The plan's row                                                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `split`        | Stratified split: the Yes share is the same in each part (within one point), and saving says the table has a split column                  |
| `edit-cell`    | Edit one cell: one row changes, the hint offers the rest, and "change them all" adds one Replace step                                      |
| `rename-value` | Gender caret, rename a value: one step, every row of it changes, and the counts are the whole table's                                     |
| `data-type`    | Yes / No becomes True / False for every row; `00123` stays text through the import and through Apply                                       |
| `churn-card`   | The Churn Rate card shows the rate worked out from the rows (not a count in thousands), and as a percentage when formatted                |
| `heatmap`      | Four numbers and a true/false field in Values give a 5 × 5 correlation matrix equal to the one worked out from the rows                    |
| `e2`           | Exercise E2: bins of 6, customers by bin with Churn as the legend in number order, data labels, a title, and a churn-rate line            |
| `percentage`   | A column formatted as a percentage shows in the Transform grid, is still formatted after Apply, and shows as a percentage on a card       |
| `restore`      | Restore v2 creates v5 with v2's rows, v5 is current, and a dashboard card shows v2's row count                                             |
| `from-examples` | Column from examples (the plan's Later tab): type two results, the tool shows the rule as a formula, fills the third row, and adds a Custom column |
| `job-centre`   | A Tune search is a job in the job centre: listed with progress, Pause and Resume (the running trial finishes first), Cancel |
| `models`       | Train a logistic regression, a random forest and a small network in Model Builder; the Compare page's values equal the evaluation records; the Explain waterfall ends at the row's probability (also for a row outside the sample); a 20-trial Tune study can be paused, finishes, and Apply best changes the node |
| `formula-rows`  | Custom columns in the Transform window: a running total, a rank within groups, PROPER and a regular expression equal what is worked out from the rows; a blank step does not show a code error; the Python and SQL views carry the helpers |
| `dataset-fields` | Convert to measure on a column with one number on every row, bins and groups saved on the dataset, and a dashboard that draws them (bins in number order, the group's counts exact, a card of the measure) |
| `boolean-values` | A true/false field in Values counts Yes, shows % Yes or counts No, in the data's own words, each equal to the rows |
| `quick-measure` | Right-click a number field: the quick measures are offered, Percent of total gives each contract's share and the bars add up to 1 |
| `d4-notice`    | A dashboard without the dismissal says once which visuals may show other numbers (a division by 0), with the row count of the sample, and Got it keeps it away (the dismissal is cleared through the dashboard's React state, since a project kept only in the browser writes the dashboard nowhere a page can edit) |
| `compare-page` | The Compare models dashboard page after a reset: slicers for version, target and part (target starting on the first), score charts, feature impact after an Explain run, regression charts when MonthlyCharges is the target |
| `tune-neural-step` | The pipeline step Tune neural network: it says what it will do, asks for a model graph, and its form offers search, trials, time limit, score, early stopping and seed |
| `profile-columns` | The Columns tab in a short window: the histogram keeps its height and draws its eight bars (a squeezed flex child once left a flat box), and the median is shown beside min, mean and max |
| `prepflow-save` | PrepFlow: an imputation step shows the real mean and median (from the train rows when the table is split) and the whole table's spread in the panel above; Save result adds v2 of the dataset as Parquet with the same rows and columns, the Source node says v2 is newer, and a new dataset can be saved too |
| `deployment-classical` | Deployment says a classical model is not listed, and why |

A check that goes through the screen the way a person does is slower than a unit test, and fragile where the layout moves: when one fails, look at the screenshot first (`QA_OUT`), then at whether the page or the check is out of date.

## PrepFlow settings redesign

Run `node scripts/qa/prepflow-settings.mjs` with the same environment variables for the centered overlay, exact training statistics, explicit preview, stale results, draft cancellation, keyboard focus restoration, searchable column selection, and both theme/viewport checks.

The `prepflow-save` check in `plan-section6.mjs` also verifies the redesigned controls, explicit Run flow action, and saving a version or new dataset.

The settings and execution suites include a real generated-Python parity test. Set `DLWAY_PREPFLOW_PYTHON` to a Python executable with pandas and numpy installed to run it; without that variable the Python integration tests are skipped.

`node scripts/qa/prepflow-canvas.mjs` checks initial centering, stable selection, removal of Grid view, explicit input selection, draft discard, and connection creation. It records profile startup and canvas frame timing; `PREPFLOW_BASELINE=1` runs only the comparable measurements.

## Studio search

`node scripts/qa/search.mjs` checks static feature/task matching, Transform and PrepFlow navigation, project-content exclusion, keyboard/IME behavior, settings focus, theme screenshots and mobile fit. It uses the same isolated browser harness and environment variables listed above.

## Sessions, browser storage and project switching

`workspace-stability.mjs` runs isolated Firefox and Chromium contexts against synthetic data. It uses the actual project, dataset, PrepFlow and account stores, real IndexedDB and OPFS, and the actual client auth gate. It checks file deletion before training, preserving workflows with missing inputs, project switching, persistence after reload, auth retry states, and retaining unsaved drafts while access is blocked during an outage. It never bypasses the application's server authentication or touches an existing browser profile.

With a local server at `http://127.0.0.1:3010` and Playwright installed in your QA tools directory:

```sh
QA_PLAYWRIGHT_MODULE=/absolute/path/to/node_modules/playwright/index.mjs \
QA_CHROMIUM=/absolute/path/to/chrome \
node scripts/qa/workspace-stability.mjs
```

`BASE` overrides the server address. Omit `QA_CHROMIUM` to use Playwright's installed Chromium. Firefox must be installed through that Playwright version (`playwright install firefox`). The script bundles its test entry into a temporary directory and removes it afterward. Interactive Google sign-in requires a real provider account; server exchange and rejection paths are covered by `__tests__/auth/googleSignIn.test.ts`.
