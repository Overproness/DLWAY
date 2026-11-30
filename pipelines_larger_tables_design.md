# Pipelines: tables larger than memory (5E)

**Status:** A1 and A2 are built and verified against a real DuckDB — its Node build and DuckDB-WASM, the engine the browser runs — and in a real browser tab (4 October, measured below). A3, B and C were built on 23 November 2026 and checked on DuckDB-WASM driven from Node, with real TensorFlow.js on the CPU, and the paged training script in the real worker in Chromium; **the whole thing in the Studio UI has not been browser-verified** (see "What was built on 23 November" below).

**Written:** 3 October 2026; real-tab measurements and the registry fix added 4 October. Builds on [pipelines_next_phases_plan.md](pipelines_next_phases_plan.md) (decision D5: start with A, then C, then B).

## The problem

Pipeline steps that touch a table load it into a `DataFrame` of JavaScript values (`loadVersionFrame`). That caps them at 200,000 rows (1,000,000 for the table side of Upsert and Replace partitions), and every run rewrites the whole table as a new version. Past that, a step fails with "limited to …" — even though DuckDB, which already sits inside every step, can read and write far more than a tab can hold as JS values.

The recipe step already avoided the problem when its steps fold into SQL: `copySelectToParquet` makes DuckDB write the result as Parquet and only the compressed bytes reach JavaScript. The work is to give the other data steps that same path.

## A — Parquet and DuckDB

### A1. The out-of-core publish path (built)

`lib/pipelines/assets/publishQueryAsVersion.ts` publishes a **SELECT** as a new Parquet version: DuckDB counts the rows, refuses a result over the limit or an empty one before anything is written, writes the Parquet file itself, and the version is recorded like any other (columns, row count, bytes, lineage, a cached profile, and the once-per-run commit). **Run SQL** now uses it, so its result is no longer held as JS rows; its limit went from 100,000 (500,000 at most) to 1,000,000 (10,000,000 at most).

Measured on DuckDB's Node build: a 3,000,000-row, four-column result publishes in about a second, the JS heap does not grow (it moved by -9 MB), and the file is 7.9 MB.

### A2. The merge steps on the engine (built)

Three steps keep a table up to date, and all three held both sides in memory. Each now has a **SQL twin** that takes over only when a side is past the old limits (rows coming in above 200,000, or a table above 1,000,000); below that nothing changes, so existing runs behave exactly as they did.

| Step                                          | Engine version                 | Takes over when                                   |
| --------------------------------------------- | ------------------------------ | ------------------------------------------------- |
| Upsert rows (including both ways of deleting) | `data/upsertSql.ts`            | incoming > 200,000 rows, or the table > 1,000,000 |
| New rows                                      | `data/newRowsSql.ts`           | either version > 200,000 rows                     |
| Replace partitions                            | `data/replacePartitionsSql.ts` | incoming > 200,000 rows, or the table > 1,000,000 |

The rule for each twin is "the same merge, rule for rule": same row order, same counts, same refusals and messages. That is checked, not assumed: `__tests__/live/duckdb*.live.test.ts` run each twin and the JavaScript original on 400 random inputs apiece and compare the whole result. A deliberately broken ordering made the check fail, so it can fail.

Measured on DuckDB's Node build: a 1,000,000-row table with 250,000 rows merged in takes about 1.1 s; 1.1M rows compared with 1M by key takes 0.4 s; three partitions of a million-row table replaced in 0.13 s.

**What it still costs:** each run reads the whole table and writes a whole new Parquet file — no longer as JS values, but still a full rewrite per version. That is A3.

### Limits stated plainly

- **Memory, measured on DuckDB-WASM but not in a tab.** The same module the browser runs (DuckDB-WASM 1.5.4, the single-threaded build) was driven from Node: `DLWAY_LIVE_DUCKDB=wasm`, `__tests__/live/duckdbWasmLimits.live.test.ts`, one process per size. The four SQL twins' equivalence tests also pass on it, so the statements are known to run on the browser's DuckDB version, not just the Node build. The engine stops at about **3.1 GiB**, an out-of-memory error rather than a slowdown.

  | Table rows | Run SQL → Parquet (4 columns)                   | Upsert, table + 25% incoming (3 columns) |
  | ---------- | ----------------------------------------------- | ---------------------------------------- |
  | 1 M        | 0.6 s, 14 MB                                    | 3 s                                      |
  | 5 M        | 2.9 s, 69 MB                                    | 16 s, about 2 GB held                    |
  | 8 M        | 5.7 s, 110 MB                                   | 28 s, about 3 GB held                    |
  | 10 M       | 7.6 s, 137 MB                                   | 33 s, about 3.8 GB held by the process   |
  | 12 M       | passes                                          | **out of memory** (3.1 GiB of 3.1 GiB)   |
  | 20 M       | 34 s, 275 MB                                    | **out of memory**                        |
  | 40 M       | 91 s, 550 MB (about 3.1 GB held by the process) | **out of memory**                        |

  What that says: a query result is bounded by the size of the Parquet file in memory, not by the row count, so Run SQL's cap is far from the engine's limit; a merge has to hold both sides at once, and for tables of three narrow columns the ceiling is between 10 and 12 million rows. A wider table reaches it sooner (the figure is set by cells, not rows). Nothing is published when it fails: the version is only recorded after the file is written, and the step now explains the failure in plain words and keeps the engine's own message after it (`stepErrors.ts`).
  **Still not measured:** a machine with little free memory, and a phone. The defaults (1,000,000 rows for Run SQL, 1,000,000 for the table side before switching to SQL) are cautious and stay.

- **Measured in a real tab (4 October, Chrome 153, a 31 GB machine, one DuckDB-WASM worker shared by the whole page).** The pipeline path is fast and light; what made the first attempt look slow was somewhere else (next section).

  | What ran in the tab                                                                   | Time | Largest browser process |
  | ------------------------------------------------------------------------------------- | ---- | ----------------------- |
  | Run SQL, 1,000,000 rows                                                               | 2 s  | about 1.0 GB (flat)     |
  | Run SQL, 5,000,000 rows                                                               | 6 s  | 1.5 GB                  |
  | Run SQL, 10,000,000 rows (the step's maximum)                                         | 10 s | 1.85 GB                 |
  | Upsert, 1,500,000 rows into an empty table (in the engine)                            | 7 s  | 1.2 GB                  |
  | Upsert, 1,000,000 rows into that table, 500,000 of them already there (in the engine) | 16 s | 1.66 GB                 |

  The second Upsert reported "500,000 added, 500,000 updated — the table now has 2,000,000 rows", which is the right answer. Profiling a 1,000,000-row Parquet file costs about 0.7 s whether the file is registered as a buffer or as a `File` read by ranges (what the app does), so the profile step that follows a publish is not a cost either. The engine's file copy (`readFile`) holds the finished file in memory, but at these sizes (14–137 MB) that did not show up.

### The flat registry: what actually limited the tab

The first real-tab attempt (Run SQL, 1,000,000 rows) took **87 s** and grew the page by about 1.8 GB; a 5,000,000-row table left in the project then **crashed the tab on every load**. None of that was the pipeline. Studio keeps a flat, in-memory copy of every dataset — `legacyDataRegistryFromProject`, which feeds Model Builder, Fine-Tune, the Code editor, Dashboard and the older Data Hub file pane — and for each dataset whose newest version is a real Parquet/CSV blob it ran `SELECT *` and turned **every row into a JS array and a JS object**. Three things made that fatal for large tables:

- it had no ceiling: a table of millions of rows needs gigabytes of JS values;
- it ran on **every** project change, and a pipeline run commits many assets, so a run started many overlapping syncs, each re-reading every dataset on the one engine worker (a trace showed the same ~100 reads piled up behind each other for five minutes);
- it re-read datasets that had not changed.

Now (`lib/dataHub/model/legacyDataRegistry.ts`, `toLegacyDataSource.ts`):

- **One sync per project at a time.** A call that arrives during one waits and shares a single further run, built from the newest project it was given.
- **Rows are kept by blob content** (hash, format and column list), so an unchanged dataset is not read again, no engine is started for it, and two datasets with identical content share the same arrays. What is kept is only what the latest sync used, so it never outgrows the registry.
- **A ceiling of 1,000,000 rows** (`LEGACY_INLINE_MAX_ROWS`, the same figure as the table side of the SQL twins). A bigger table is left out of this flat registry without being read (a version that does not record its row count is counted by the engine first). It is **still** in Data Hub's library, readable by every pipeline step and by anything that uses the engine; what it can't do is appear in the pickers of the modules that need rows as JS values (Model Builder, Fine-Tune, the Code editor, Dashboard). Nothing is shown for it there — there is no "too large" message yet.
- Reads are four at a time rather than all at once.

After the fix the same project (with tables of 1M, 5M, 10M, 1.5M and 2M rows in it) loads, and a run's registry cost is the one new dataset. A table up to exactly 1,000,000 rows is still read in full into JS (about two seconds in the tab, once, then cached). Checks: 14 new unit tests cover each rule, and each rule was broken in turn to confirm a test fails.

- Values compare as typed values after both sides are brought to one type (two numeric types become DOUBLE, any other disagreement becomes text). A DOUBLE flag column used as an Upsert delete marker reads `1.0`, not `1`.
- Steps that still hold a frame: split, train, evaluate, batch predict, validate, the code step, and the refreshes that arrive as rows (database, Kaggle, URL, Hugging Face). ML steps keep the 200,000-row ceiling on purpose (see C).

### A3. Partitions with a manifest (built 23 November; see below)

To append or replace a partition without rewriting the rest, a version needs to be a **set** of Parquet files rather than one:

- A version's asset tree already holds many files, and blobs are content-addressed, so a new version can point at the _same_ blobs as the last one for every partition it didn't change, and add or swap only the ones that changed. No copying; the old version is untouched.
- Add an asset role `partition` and a `manifest.json` asset (partition value → file hash → row count → column list). `primaryAssetPath` would name the manifest.
- Readers: `registerDatasetVersionTable` returns `read_parquet([...files], union_by_name = true)`; Data Hub, the profile, export and the dashboard loader each need to handle a manifest-backed version (they assume one primary file today).
- Replace partitions becomes: write the new partition files, build the new manifest, publish. Upsert stays a rewrite of the affected partitions only if the table is partitioned by something the key implies; otherwise it rewrites the table.

Why it is not built yet: it changes what a dataset version _is_, and every module that opens one must be checked in a browser. It should be built with the browser tooling running, one reader at a time (Data Hub preview → profile → export → dashboard).

## C — Training without holding the table (built 23 November; see below)

TensorFlow.js `model.fitDataset(tf.data.generator(...))` is the DataLoader equivalent: the model pulls batches, and nothing needs the whole table in memory.

- **Where batches come from:** the main thread (which already has the engine) reads the train partition in order — `SELECT … FROM <parquet> WHERE split='train' ORDER BY <row number>` in pages of a few thousand rows — encodes them the way the generated code does (`resolveFeatureHeaders`, one-hot targets), and posts typed arrays to the worker on request.
- **Worker side:** the generated script builds `tf.data.generator` over a `dlway.nextBatch()` that awaits the next message; epochs reset the page cursor. Shuffling is by shuffling page order plus an in-buffer shuffle (`dataset.shuffle(bufferSize)`), not a global shuffle — a stated difference from today's.
- **Evaluate and batch predict** already work in batches over a payload; they would read pages from the engine the same way.
- **What it needs to be proven:** a real browser run of the TF.js worker (the worker can't run under Vitest). The generator and the page reader can be unit-tested; "training on 2 million rows does not hold 2 million rows" needs a browser, with the JS heap measured.

## B — Chunked steps (built for batch prediction, 23 November; see below)

Row-wise steps (batch predict, filter, simple transforms) can process a table in chunks and write each chunk's output as a Parquet partition (A3), so they never hold more than a chunk. Sorts, joins and aggregations stay in DuckDB (A). B depends on A3 and is worth doing only for batch prediction, where a model has to be applied row by row anyway.

## Order

1. **Done:** A1, A2.
2. **Done (4 October):** measured A1/A2 in a real tab at 1–10M rows (above); the defaults stay. It found, and the fix removed, the registry ceiling.
3. **Done (23 November):** A3, C, B — in that order, as built. Checked on DuckDB-WASM from Node and real TensorFlow.js; not yet in the Studio UI.
4. **Next:** the browser pass (below), then 10-million-row measurements of the chain in a real tab.

## What was built on 23 November

All of it is checked by integration tests that run the real DuckDB-WASM (the browser's engine, driven from Node), the real stores and real TensorFlow.js on the CPU, with a table of 250,000 rows (past the 200,000-row limit), and the paged training script was run in the real `/tfjs-worker.js` in Chromium. **None of it has been run through the Studio UI**, which needs a signed-in browser.

### A3 — a table kept as partitions

- A version's primary asset is a small JSON **manifest** (`formatId: "partitioned-parquet"`, `lib/dataHub/partitions/manifest.ts`): the partition column, the table's columns with the engine's own type names, and one entry per partition (key, file path, rows, bytes, content hash), in the order the partitions came into the table. Each partition's Parquet file is an ordinary tree asset (`role: "partition"`), so garbage collection, export bundles, storage accounting and compaction already see it. A new version points at the **same blobs** for every partition it did not change.
- **Replace partitions** has "Keep each partition as its own file" (`storage: "partitioned"`). A run writes only the partitions that arrive (each is read from the incoming rows by the engine, never as JavaScript rows; there is no 200,000-row limit on the incoming side), swaps them into the manifest in place, and appends new ones in arrival order. The same rows again give the same Parquet bytes, so the step recognises "nothing to change" and adds no version. A table that was one file is cut into partitions the first time, in the order each partition first appears. Switching the option off writes one file per version again.
- **What is different from the one-file merge, said in the step:** rows are grouped by partition; a column that changes between a number and text is refused (each partition keeps its own types; the fix is a cast); a table with rows that have no partition value cannot be cut up; the partition column cannot change once the table is partitioned.
- **Readers.** `registerDatasetVersionTable` (every pipeline step), Transform's `loadDatasetSource`, the profile session and the flat registry (`toLegacyDataSource`) register every partition and read them with `read_parquet([...], union_by_name = true)`; a column a newer partition added reads as empty in the older ones. Save Files writes a partitioned table as one Parquet file (the engine writes the partitions together; compressed bytes pass through memory, not rows). The availability check says which partition is missing. Mutation-checked: disabling any of the three readers' branches fails the test.
- **Not changed, and worth knowing:** Upsert rows, New rows and Replace partitions in its default mode still write a single file (they read a partitioned table fine). The Research dataset binding reads a primary file's bytes directly and was not changed: it accepts only CSV, TSV and JSON, so a partitioned version is refused there with its usual message rather than read wrongly. The portable exporter and Deployment get their rows through the flat registry (which reads partitions, up to its 1,000,000-row ceiling) or a cached profile (which a partitioned publish writes).

### B — batch prediction a chunk at a time

A table past 200,000 rows with a model that reads table columns is scored in chunks of 20,000 rows (`lib/pipelines/ml/predictInChunks.ts`). One TF.js worker stays up for the whole table and asks for each chunk with `dlway.pull`; the chunk's own columns, exactly as the engine holds them (no JavaScript round trip), are joined by position to the predictions and written as one Parquet partition. The result is a partitioned table with `row_id`, the input's columns, the prediction, its confidence, a probability per class and a status — the same columns as the in-memory step. A cancel terminates the worker and publishes nothing; "fail on a bad row" names the rows. Measured only for correctness (250,000 rows, 13 partitions, predictions equal to the model's arithmetic to float32 precision). A model on an encoder (text or pictures) is still limited to 200,000 rows.

### C — training without holding the table

- **Split dataset** past 200,000 rows runs inside the engine (`data/splitSql.ts`): random, stratified or sequential, with the transform's fractions and rounding; the shuffle is a seeded hash of each row's position (the same table and seed give the same split; it is **not** the random-number generator a small table uses), and the table is written in shuffled order, so a table that arrives sorted by its label still gives every page every class. Up to 10,000,000 rows.
- **Train model** past 200,000 rows registers the table in the engine, reads the classes of each target and the size of each partition with SQL, checks that the features are numbers there, and runs a new paged branch of the code generator (`GenerateTFJSCodeOptions.paged`): each epoch visits the training pages in a shuffled order, each page is fitted for one epoch (rows of a page are shuffled by `fit`), the validation partition is evaluated page by page after each epoch (the loss and accuracy are weighted by rows), and the test partition once at the end. The worker gets each page from `dlway.pull` (typed arrays, transferred). The saved model and its records are the in-memory step's.
- **Evaluate model** past 200,000 rows reads each partition a page at a time and keeps only each row's actual and predicted class (and, up to 1,000,000 rows, its probabilities for ROC-AUC; above that the ROC is left out and said so).
- **The channel.** `public/tfjs-worker.js` gained `dlway.pull(request)`; `TfjsClient` gained `onPull`. Additive: the Code editor's hook ignores the new message types. Run in real Chromium with a transferred-typed-array pager: 16 pulls, 3 epochs, validation and test evaluation, and the model captured.
- **Different from the in-memory step, said in the step:** shuffling is within a page and of the page order, not global; the numbers differ from the in-memory path for the same seed; only tabular data, one or several outputs, and a classical-ML graph or a picture manifest is refused with the reason.
- **Checked:** a 250,000-row table sorted by class: the split counts are exact (175,000 / 37,500 / 37,500), its first 2,000 rows hold both classes, the same seed gives the same rows; six epochs of paged training reached over 90% on the validation rows of a line-separable table; Evaluate on the test partition said the same.

### Still open for this note

- **A browser pass in the Studio** of all of the above (the Pipelines editor with the new option, a partitioned table in Data Hub's preview, profile and Transform, the paged train in a tab with the JS heap measured). It needs a signed-in browser: the Studio's session check cannot be satisfied by the mocked sign-in the older smokes used.
- Upsert, New rows and the other merge steps writing partitions; chunked evaluation and scoring for models on encoders; paged training for images; a global shuffle across pages; measuring the chain at 5 and 10 million rows in a real tab.
