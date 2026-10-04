# Data Hub verification — 4 October 2026

This pass used the running Chromium browser through Playwright CDP, the real Studio at `localhost:3000`, its authenticated session, and an isolated **Data Hub live QA 2026-10-04** project. Successful connector responses, imports, transformations and storage were not mocked. Unit tests cover additional failure cases. No Kimi calls were needed, and credentials are absent from these scripts and artifacts.

## Datasets and expected results

| Source | Actual input | Checks |
| --- | --- | --- |
| Repository Iris | `public/samples/iris.csv`, 150 × 5 | Three exact duplicate rows; sepal-length mean 5.8433333333; 50 setosa observations, 48 after deduplication; 34 values outside a 5–7 sepal-length constraint. |
| Seaborn Titanic | [Publisher CSV](https://raw.githubusercontent.com/mwaskom/seaborn-data/master/titanic.csv), 891 × 15 | 107 exact duplicates, 177 missing ages, 688 missing decks; URL import and profile. |
| Kaggle Iris | `uciml/iris`, original ZIP containing CSV and SQLite, each 150 × 6 | Real current-token authentication, search, licence, file catalogue, ZIP extraction, populated v1 and Kaggle provenance for both children. |
| Hugging Face Iris | `scikit-learn/iris`, public Parquet, 150 × 6 | Download and remote link, exact 150 distinct IDs, profiles and upstream update check. |
| Gapminder | `tests/datasets/gapminder_full.csv`, 1,704 × 6 | Loaded into the QA Postgres table with an additional primary-key column; complete snapshot has 1,704 × 7, rather than the previous 1,000-row preview. |
| Repository large CSV | `Human_Procrastination_Dataset_ABS.csv`, 105,174,262 bytes, 627,866 × 25 | Real file import, header exclusion from cursor count, exact DuckDB count, populated v1 and a bounded full preview. Its research provenance was not independently verified. |
| COCO8 | [Ultralytics dataset](https://docs.ultralytics.com/datasets/detect/coco8/), original publisher archive | Eight actual JPEGs, eight YOLO label files and two documentation files; eight correct image/label links, decoded dimensions and preserved folder splits. |
| Audio and video | [MDN MP3 example](https://github.com/mdn/webaudio-examples/tree/main/audio-analyser), [MDN video sample](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment/Media_fragments) | Actual MP3: 40.933877551 seconds, 44.1 kHz stereo. Actual MP4: 5.056 seconds, 48 kHz stereo AAC. Both import as 1 × 12 metadata tables at v1. |

Iris was converted without inventing observations into TSV, JSON, JSONL, XLSX, Arrow and Parquet, plus semicolon, headerless and UTF-16 CSV variants. These are format comparisons of the same actual records.

## Browser coverage

| Feature or combination | Result |
| --- | --- |
| File import → lineage → profile | **Pass.** New content is v1; there is no empty placeholder v1 followed by an import v2. |
| MP3 + MP4 + Markdown + PDF combined import | **Pass.** Resolved the actual README duplicate, then opened all four populated v1 previews: 1 × 12, 1 × 12, 1 × 6 and 1 × 7 respectively. Checked media metadata, COCO8 text and PDF text/OCR flag. The PDF is the repository's synthetic acceptance document, not a published study. |
| Duplicate import | **Pass.** Both Keep copy and Link it work; linked TSV retains all 150 rows and headers. |
| Historical duplicate → reload → Link it | **Pass in the real browser and regression tests.** A string-only semicolon Iris import becomes a 147-row deduplicated v2; linking its original bytes after reload creates a 150 × 5 v1 using the exact original parsed-content hash. |
| Import parsing choices → reload → profile → bundle copy | **Pass.** Delimiter, header selection, UTF-16 decoding and string-only parsing survive. |
| CSV, TSV, JSON, JSONL, XLSX, Arrow, Parquet and SQLite | **Pass.** Actual Iris rows and column counts, profiles and usable transform sources. |
| Kaggle → ZIP → multiple datasets | **Pass.** Current token, actual catalogue/download/extraction, both children named at confirmation and both retaining their source. |
| Public Hugging Face download and remote link | **Pass.** Import, profile, exact unique count and up-to-date check. |
| Database connection → test → browse → live/snapshot import | **Pass for local Postgres and MySQL.** Connection selection follows the tested connection. |
| Connection import count and flags → two reloads | **Pass.** Saved PostgreSQL Gapminder live/snapshot bindings restore the count and both imported flags; identity uses the exact table reference rather than its display name. Trashed imports and other projects are excluded in regression tests. |
| Connection Writes settings → save → reopen | **Pass.** All five modes, table/row fields and automatic-mode table-list requirement. Saved a restricted dry-run setting on the QA connection, reopened it, then restored its original off policy. No external write was submitted. |
| Postgres Gapminder live source → complete snapshot → reload | **Pass.** Live preview is explicitly limited; snapshot contains all 1,704 rows. Live and snapshot imports coexist; a new live binding reconnects after reload. |
| Live database → Transform | **Pass.** Requires a snapshot instead of silently transforming the 200-row preview as the entire table. |
| Search, grid/list, sorting, collection and smart collection | **Pass.** Column-name search finds Titanic by `deck`; tags, collection membership and Iris smart filters work. |
| Bulk actions, archive, trash and restore | **Pass.** Tested with converted Iris datasets, including re-profile jobs. Permanent deletion of unrelated data was not performed. |
| Schema roles and validation | **Pass.** Species target, numeric range violations and leakage display; save and reopen. |
| Filter setosa → dedup → save → compare → pin/rollback/promote | **Pass.** Exactly 48 rows in v2, retained 150-row v1, version diff, pin and current-version changes. |
| Transform settings | **Pass for adding, editing, toggling and removing all 29 ribbon tools.** This is settings coverage, not a claim that all possible recipes were executed. |
| SQL scratch → convert to steps → dedup → save | **Pass.** Actual XLSX observations yield 48 setosa rows. SQL dedup with all five Iris columns yields 147 rows. |
| JSONL + Parquet union | **Pass.** Default JSON mapping field produces 300 × 5 and persists as v2. |
| SQLite + Hugging Face keyed join | **Pass.** Join on `Id` produces 150 × 12 and persists as v2. |
| Folder import → roles → extraction → splits → save/reload | **Pass.** Actual Iris folder; new rule and extracted-column forms stay open while typing. |
| New folder → drag a file → version history | **Pass.** Inline folder creation and moving README create the expected versions and tree. |
| Folder manifest export | **Pass.** CSV, JSONL and Parquet outputs each contain 2 × 4 and start at v1. |
| Folder loader previews | **Pass.** pandas, PyTorch, tf.data and Hugging Face code previews. These previews were inspected, not executed as training jobs. |
| COCO8 wizard → detected YOLO structure → dimensions → folder splits | **Pass.** Detection reaches Structure Manager, eight pairs link, and train/validation rules preserve image/label pairs. |
| ERD drag connection → validate → measure → export → reload | **Pass.** One-to-one Iris IDs, zero orphans both ways, quoted table-name mean 5.8433333333, JSON/DDL/Pandera/Pydantic exports and persisted relationship/measure. |
| Bundle Downloads → inspect ZIP → import copies → profile/history | **Pass.** Two datasets and three versions, including parsed content; the actual imported copies retain v1/v2 and string parsing choices. |
| Invalid URL, unsupported protocol and real HTTP 404 | **Pass.** Visible errors, no ready import and disabled confirmation. |
| Damaged bundle → failed job → retry | **Pass.** Visible diagnostic and attempt count advancing to two. |
| Pause queue → prioritise → remove queued import → resume | **Pass.** Only the QA job was removed; queue resumed. |
| Storage usage → cancel global cleanup → QA-project cleanup | **Pass.** Project cleanup completes; referenced current and historical transform content remains readable. Global cleanup was cancelled. |
| Reload during slow project hydration | **Fixed and regression-tested.** An early blank manifest previously overwrote the saved asset list when hydration exceeded the 250 ms autosave delay. Writes now wait for hydration. |

## Fixes made

- Imports publish the dataset, initial populated version and file tree in one IndexedDB transaction. Synchronous cloning errors abort the transaction; duplicate IDs cannot overwrite an existing dataset. Existing historical version numbers are preserved.
- Fixed clipped duplicate-import buttons, the Hugging Face home entry point, and complete confirmation/provenance for archive children.
- Added current Kaggle token authentication and a bounded paginated catalogue fallback; legacy username/key authentication remains supported.
- Normalized Kaggle's small per-entry ZIP64 sizes before extraction, retaining archive bounds and oversized-entry rejection.
- Preserved parsed import content in version assets, linking, portable bundles and retention cleanup. Added bounded parsing for formats DuckDB cannot read directly, with explicit column types.
- Fixed Link it when the matching original version is historical and absent from the current-version memory cache after reload.
- Fixed cursor header counts, JSONL blank-line handling, range bounds and unsafe integer coercion. Large delimited imports now disclose and enforce the streaming parser's supported choices.
- Saved complete live database references, restored authenticated bindings after reload, preserved an existing usable binding when renewal fails, and refused preview-only data in Transform. Snapshots use the batch API, a fixed upper key and truthful truncation reporting.
- Rebuilt connection import counts and flags from saved current versions instead of temporary component state; live/snapshot and exact table identities remain distinct.
- Replaced approximate distinct counts with exact counts. Fixed column-name search, rename propagation to lineage and quoted table identifiers in measure formulas.
- Stopped repeated unchanged Transform previews; accepted validated JSON text in union/join mapping fields; released session-owned DuckDB file registrations.
- Fixed Structure rule/column editing, inline folder creation, wizard detection handoff, and accessible ERD connection ports. Added explicit bundle Downloads.
- Prevented pre-hydration project writes from erasing saved asset metadata. The isolated QA project's asset list was recovered from its intact dataset/version records; its version contents and file bytes were unchanged.

## Verification commands and evidence

Reusable fixture and browser scripts:

```powershell
node scripts/datahub-qa-fixtures.mjs --coco8 --media
node scripts/research-cdp-driver.mjs scripts/datahub-cdp-regression.mjs
node scripts/research-cdp-driver.mjs scripts/datahub-cdp-failures.mjs
node scripts/research-cdp-driver.mjs scripts/datahub-cdp-media.mjs
node scripts/research-cdp-driver.mjs scripts/datahub-cdp-connections.mjs
node scripts/research-cdp-driver.mjs scripts/datahub-cdp-historical-link.mjs
npx vitest run
npx tsc --noEmit
npm run build
```

The browser must already be running with CDP on port 9222 and Studio logged in. The basic regression requires a selected project whose name includes QA, and creates a unique dataset. The other browser scripts require the existing isolated **Data Hub live QA 2026-10-04** project and its checked **Iris local QA** dataset (150-row v1, 48-row v2); the connection script also requires the saved Gapminder live/snapshot imports. The historical-link script varies only the CSV line endings to make its actual Iris input unique, then creates two datasets. The failure script deliberately creates invalid inputs, resumes the queue in `finally`, and confines garbage collection to that project. No browser or profile is closed. Direct CDP screenshot capture avoids an intermittent Playwright capture synchronization timeout found during this pass; test scripts wait for their UI state before capturing.

Local evidence is in the ignored `.research-validation/` directory:

- `datahub-tests-final.json`: **2,936 passed, zero failed, 104 skipped** across 329 passing and 14 skipped test files. Skipped opt-in tests are not counted as passing.
- `datahub-live-adapters.json`: **18 passing live Postgres/MySQL/HTTP tests**, zero failures/skips. The HTTP suite uses JSONPlaceholder's test service; it is a connector check, not an actual research dataset.
- `datahub-lint-delta.json`: changed-file lint compared with committed file contents; zero introduced errors or warnings, with one pre-existing error in changed files.
- TypeScript and the production build pass. The build's bundle-discipline gate passes (1,189 files scanned, 21 guarded packages).
- `datahub-build.log`: successful production compilation, TypeScript and static-page generation.
- `cdp-1791118126032/`: maintained import/v1/profile/filter/dedup/v2 browser regression.
- `cdp-1791113958579/`: exact large-CSV count.
- `cdp-1791113670687/`: persisted ERD relationship and measure.
- `cdp-1791114339928/`: actual union and join.
- `cdp-1791114534507/`: bundle import; `cdp-1791115260675/` also checks the imported string-parsed copy.
- `cdp-1791114765956/`: Kaggle provenance for both archive children.
- `cdp-1791115028795/` and `cdp-1791115260675/`: actual COCO8 links, dimensions and folder splits.
- `cdp-1791116956089/`: successful project storage cleanup and readable history afterward.
- `cdp-1791119141467/`: maintained failure, queue and project-storage regression.
- `cdp-1791117964599/`: maintained MP3/MP4/Markdown/PDF regression, including all four loaded preview screenshots.
- `cdp-1791118344722/`: connection write-settings validation and persistence; original off policy restored.
- `cdp-1791119060093/`: saved connection count and both import-mode flags after reload.
- `cdp-1791119429794/`: historical string-only Iris import linked after transformation and reload; exact original parsed-content hash retained.

## Limits and unverified paths

- New imports start at v1. The pass does not renumber older datasets or erase their recorded history.
- Database imports made before complete table references and import modes were saved may need re-importing to reconnect or restore their imported flag; display names are not guessed into bindings.
- Live SQL Server, Snowflake, BigQuery and vector services, private/gated Hugging Face, and external database write approval were not verified here; suitable live accounts/servers were unavailable. Adapter/unit coverage is not labelled as a live pass.
- S3/GCS/Azure import and shared dataset visibility are disabled product features. Video support currently reads container metadata; playback and frame extraction are not offered.
- Downloads-based bundles were verified. Native folder archive/restore permissions and disk export were not verified against a real chosen directory.
- Streaming delimited imports over 2 MB currently require UTF-8, first-row headers, double quotes and inferred types; the delimiter remains editable. This is now disclosed in the import screen.
- Complete database snapshots remain capped at 25,000 rows with truncation disclosed. Key-bounded reading is not a repeatable-read transaction; offset sources carry the weaker consistency warning.
- Some transforms only operate in the bounded browser preview; SQL/native formats support larger tables. Non-native profiling/transform parsing has a 16 MB / 200,000-row limit and directs larger inputs to Parquet.
- Folder random splitting treats files as samples; use grouping or folder rules to keep images with their labels. COCO8 pair preservation was verified with folder rules.
- Specialized scientific, tensor, medical and 3D formats have automated fixture coverage; each was not browser-tested with a real domain dataset. Full browser/connector coverage is distinguished above from settings coverage and unit tests.
