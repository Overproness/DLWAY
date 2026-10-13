# 00 — Conventions

## 1. ID scheme

| Prefix | Meaning | Example |
|---|---|---|
| `Pnn` | Pipeline (stage) | `P05` = Joins |
| `Pnn.Smmm` | Step inside a pipeline | `P05.S014` = fuzzy join step |
| `GOLD-nn` | Golden test case with exact expected output (see `90-golden-test-cases.md`) | `GOLD-07` |
| `SEM-nn` | Semantic decision you must make and document (see `92-semantics-and-gotchas.md`) | `SEM-03` rounding |
| `[XL]` `[PQ]` `[PP]` `[KN]` `[PBI]` `[TB]` `[TP]` `[AX]` `[QK]` `[LK]` `[GS]` | Which incumbent the feature comes from | see table below |

### Incumbent tags

| Tag | Product |
|---|---|
| `[XL]` | Excel grid, formulas, charts, PivotTables, ToolPak, Solver |
| `[PQ]` | Power Query (in Excel, Power BI, Dataflows) — the M language |
| `[PP]` | Power Pivot / Analysis Services Tabular model (shared by Excel & Power BI) |
| `[KN]` | KNIME Analytics Platform + KNIME Hub/Server |
| `[PBI]` | Power BI Desktop/Service/Fabric |
| `[TB]` | Tableau Desktop / Server / Cloud |
| `[TP]` | Tableau Prep Builder / Conductor |
| `[AX]` | Alteryx Designer / Server |
| `[QK]` | Qlik Sense |
| `[LK]` | Looker / LookML |
| `[GS]` | Google Sheets |

## 2. Step template

Every step in every pipeline follows this shape (sometimes compressed into a table row):

```
### Pnn.Smmm — <Short name>
- Tools:        [XL][KN][PBI]...   (who has this feature)
- Input:        <dataset / previous step output>
- Operation:    <what the user does in the UI, independent of any one tool>
- Config:       <every option the incumbents expose; your UI must expose the same>
- Expected:     <shape / values / behaviour that must result>
- Gold:         GOLD-nn (when there is an exact numeric answer)
- Edge cases:   <inputs that break naive implementations>
- Semantics:    SEM-nn (when incumbents disagree)
```

Compressed table form used for long feature lists:

| Step | Feature | Tools | Config to test | Expected |
|---|---|---|---|---|

## 3. Acceptance levels

Each step is scored at one of four levels. Parity requires **L2** everywhere and **L3** on anything marked ★.

| Level | Name | Meaning |
|---|---|---|
| L0 | Missing | Feature not available |
| L1 | Workaround | Achievable only via code/script or several unrelated steps |
| L2 | Parity | First-class UI feature producing the same result as the incumbent |
| L3 | Parity + UX | L2, plus: preview of result before apply, undo, appears in lineage/step history, parameterizable, works on GlobalMart Full within the performance budget in `P18` |
| L4 | Better | Measurably better than the best incumbent (fewer clicks, faster, more options) |

## 4. Non-functional expectations on **every** step

These are implicitly tested by every step; don't repeat them per step but do test them:

1. **Step history / applied steps** — every operation recorded, reorderable, renamable, deletable, with the downstream impact shown (Power Query "Applied Steps", Tableau Prep flow, KNIME node chain).
2. **Live preview** — sample of output visible while configuring (Power Query preview, Tableau Prep profile pane, KNIME node output port view).
3. **Schema propagation** — downstream steps know column names/types before execution (KNIME spec propagation, Power Query type metadata).
4. **Error surfacing** — row-level errors kept, counted and inspectable, not silently dropped (Power Query "Keep Errors" / "Remove Errors", KNIME missing-value cells).
5. **Determinism** — rerunning on the same input yields byte-identical output (incl. sort stability and random seeds).
6. **Parameterization** — any literal in a config can be replaced by a parameter / flow variable.
7. **Code view** — the UI step has a code equivalent (M, DAX, SQL, Python) viewable and editable (Power Query Advanced Editor, KNIME script nodes, Tableau calc editor).
8. **Null safety** — every step defines behaviour for null, empty string, NaN, ±Inf, and error values (see `SEM-01`).
9. **Unicode safety** — `Élodie Martin` and CJK/RTL text survive every step.
10. **Undo/redo** — at least 50 levels.

## 5. How to score parity

1. Run each pipeline on GlobalMart Mini; record level per step in `91-feature-parity-matrix.md`.
2. Compute parity % per incumbent = (#features of that incumbent at ≥L2) / (#features of that incumbent).
3. Release gate suggestion: ≥95% for Excel/PQ, Power BI and Tableau; ≥90% for KNIME (KNIME's long tail of niche nodes is large); 100% on ★ items.

## 6. Datasets referenced

- **Mini** — 12 orders, exact numbers, used for golden tests.
- **Full** — 5M orders + dimension tables, defects injected at known rates, used for P20 and performance.
- **Side datasets** — small special-purpose inputs (JSON, XML, PDF, images, shapefiles, text corpora) defined in `01-reference-datasets.md` §3.
