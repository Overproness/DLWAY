# Studio functionality search

Global search finds where app functionality lives. It uses static module, tool and setting metadata only.

- Ctrl/Cmd+K opens the header search; Ctrl/Cmd+Shift+P and F1 keep opening commands.
- “Transform” opens the Transform surface in Data Hub. If no dataset is selected, explain how to choose one.
- “Imputation” opens PrepFlow. Everyday task aliases and typo tolerance help people find other tools.
- Transform stays inside Data Hub and owns Power Query-style table shaping: creating columns, formulas, filtering, grouping, joining and reshaping tables.
- PrepFlow owns ML preprocessing for tabular data, images and audio. Tool palettes have no repeated IDs; existing saved steps continue to execute.
- “Add column” and “create a column” open the Add column tab in Transform. Media preprocessing and fitted ML tools route to PrepFlow.
- Results show the feature name, module and description, with filters for Modules, Tools and Settings.
- Selecting a feature navigates to it; it does not execute a tool or alter project data.
- Global search does not index or search user projects, assets, datasets, files, file contents, graph nodes, widgets, runs or conversations.
- Existing project/file search remains in the code editor. Global search can link to that feature.
- Keep keyboard navigation, IME handling, Escape focus restoration, theme support and mobile layout.

Implemented in `lib/search/` and `components/studio/search/`. The static catalogs are generated from application definitions and checked during prebuild. See `lib/search/README.md` for maintenance and verification.
