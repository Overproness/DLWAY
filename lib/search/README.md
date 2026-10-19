# Studio feature search

Ctrl/Cmd+K opens a catalog of Studio modules, tools and settings. It answers “where can I do this?”: **Transform** opens the Transform surface in Data Hub; **imputation** opens PrepFlow. Ctrl/Cmd+Shift+P and F1 continue opening commands.

The catalog is static application metadata. It does not read or index project names, files, file contents, datasets, assets, graph nodes, widgets, runs or conversations. There are no project providers, live-content subscriptions, text caches or indexing workers. The code editor retains its existing file search and replace controls; global search includes a shortcut to that screen.

`catalog.ts` combines module names, curated task aliases, generated tool definitions and generated setting labels. Exact names and exact task phrases precede broad title prefixes/words, partial aliases, descriptive metadata and typo matches. Matching folds accents and camelCase, supports quoted phrases, and allows one edit for 4–7 character tokens or two for longer tokens. Results are deterministic and paged in groups of 50.

Tool ownership comes from `lib/ml/preprocessing/surfaces.ts`, shared by both palettes and catalog generation. Data Hub's Transform owns Power Query-style column creation, formulas, row filtering, grouping, joins and reshaping. PrepFlow owns fitted preprocessing, encoding, scaling, sampling for ML, image/audio preprocessing and model diagnostics. Tool IDs never appear in both palettes. Moving a palette entry does not unregister its implementation, so existing saved steps keep working.

Selecting a result navigates to its module or setting. “Add column” opens Transform's Add column tab; other Transform tools reveal their ribbon tab. Transform opens against the dataset already selected in Data Hub; without one, it explains that a dataset must be chosen. Imputation, image augmentation and audio preprocessing lead to PrepFlow. Search never adds a step, applies a transform, changes settings, trains a model or runs a pipeline.

`npm run build:search-catalog` regenerates the static catalogs after tools/settings change. `npm run check:search-catalog` detects drift and runs during prebuild. Runtime search imports the generated JSON, not tool renderers or ML implementations.

Verify with `npx vitest run __tests__/search`, `npx tsc --noEmit`, `npm run check:search-catalog`, and `node scripts/qa/search.mjs`. The browser script uses the existing isolated QA harness; see `scripts/qa/README.md` for its environment variables.
