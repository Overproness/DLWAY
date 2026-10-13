import type { Transform, DataFrame, TransformResult, Column, CellValue } from "../../types";
import { registerTransform } from "../../registry";
import { joinManualRenames } from "../../recordParam";
import { levenshtein, jaroWinkler } from "../../stringDistance";

export interface KeyPair {
  left: string;
  right: string;
}

export type JoinType = "inner" | "left" | "right" | "outer" | "anti_left" | "anti_right";
export type ConflictStrategy = "suffix_both" | "prefer_left" | "prefer_right" | "manual";
export type FuzzyMethod = "levenshtein" | "jaro_winkler";

interface Params {
  keyPairs: KeyPair[];
  joinType: JoinType;
  fuzzyMatch: boolean;
  /** levenshtein: max edit distance (integer, lower = stricter). jaro_winkler: min similarity
   *  0–1 (higher = stricter). The node form swaps the slider's range/label based on fuzzyMethod. */
  fuzzyThreshold: number;
  fuzzyMethod: FuzzyMethod;
  columnConflictResolution: ConflictStrategy;
  /** Used when columnConflictResolution === "manual". Keyed by "{originalName}_{left|right}" —
   *  the same name the suffix_both strategy would have generated — so "manual" reads as
   *  "suffix_both, but you can override any of the generated names" rather than a separate
   *  free-form renaming scheme. */
  manualRenames: Record<string, string>;
}

interface RightIndex {
  rightColumns: Column[];
  rightRowCount: number;
  /** composite key -> right row indices (a right key may match multiple rows). */
  exactIndex: Map<string, number[]>;
}

interface State {
  rightColumns: Column[];
  rightRowCount: number;
  exactIndexEntries: [string, number[]][];
  keyPairs: KeyPair[];
  joinType: JoinType;
  fuzzyMatch: boolean;
  fuzzyThreshold: number;
  fuzzyMethod: FuzzyMethod;
  columnConflictResolution: ConflictStrategy;
  manualRenames: Record<string, string>;
  /** Unique right keys, capped — used to bound the fuzzy fallback scan (O(n*m) on this set only). */
  fuzzyKeyCandidates: string[];
}

/** Fuzzy match is O(n_left * min(unique_right_keys, cap)) — this cap keeps that bounded on large
 *  secondary datasets, at the cost of skipping fuzzy matching against the tail of a very
 *  high-cardinality key column. Documented limitation (PLAN 3.2). */
const FUZZY_CANDIDATE_CAP = 3000;

// A control character is vanishingly unlikely to appear in real key values — used to separate
// composite-key parts so multi-column keys can't collide across field boundaries, e.g.
// ["ab","c"] vs ["a","bc"] would otherwise both stringify to the same plain-concatenated key.
const KEY_PART_SEPARATOR = String.fromCharCode(1);

/** The key of a row, or null when any of its key cells is empty (nothing, or an empty text): a blank key never matches another, as NULL = NULL is not true in the
 *  database that runs this join on a large table, and a join that paired every empty cell with every other would only multiply rows. */
function compositeKey(row: Record<string, CellValue>, keys: string[]): string | null {
  if (keys.some((k) => row[k] === null || row[k] === undefined || row[k] === "")) return null;
  return keys.map((k) => String(row[k])).join(KEY_PART_SEPARATOR);
}

function columnsToRecords(columns: Column[], rowCount: number): Record<string, CellValue>[] {
  const rows: Record<string, CellValue>[] = Array.from({ length: rowCount }, () => ({}));
  for (const col of columns) {
    for (let i = 0; i < rowCount; i++) rows[i][col.name] = col.values[i];
  }
  return rows;
}

function buildRightIndex(rightDf: DataFrame, rightKeys: string[]): RightIndex {
  const rightRows = columnsToRecords(rightDf.columns, rightDf.rowCount);
  const exactIndex = new Map<string, number[]>();
  rightRows.forEach((row, i) => {
    const key = compositeKey(row, rightKeys);
    if (key === null) return;
    const bucket = exactIndex.get(key);
    if (bucket) bucket.push(i);
    else exactIndex.set(key, [i]);
  });
  return { rightColumns: rightDf.columns, rightRowCount: rightDf.rowCount, exactIndex };
}

function resolveColumnName(
  name: string,
  side: "left" | "right",
  leftNames: Set<string>,
  rightNames: Set<string>,
  strategy: ConflictStrategy,
  manualRenames: Record<string, string>,
): string | null {
  const collides = leftNames.has(name) && rightNames.has(name);
  if (!collides) return name;
  if (strategy === "prefer_left") return side === "left" ? name : null;
  if (strategy === "prefer_right") return side === "right" ? name : null;
  const suffixed = `${name}_${side}`;
  if (strategy === "manual") return manualRenames[suffixed] || suffixed;
  return suffixed; // suffix_both
}

/** True when `a`/`b` are close enough under the configured fuzzy method. Levenshtein and
 *  Jaro-Winkler point in opposite directions (distance vs. similarity), so the threshold
 *  comparison flips accordingly. */
function fuzzyIsMatch(a: string, b: string, method: FuzzyMethod, threshold: number): boolean {
  return method === "jaro_winkler" ? jaroWinkler(a, b) >= threshold : levenshtein(a, b) <= threshold;
}

/** Higher is better regardless of method — lets findMatches pick the single best candidate with
 *  one comparison operator instead of branching on method at every comparison. */
function fuzzyScore(a: string, b: string, method: FuzzyMethod): number {
  return method === "jaro_winkler" ? jaroWinkler(a, b) : -levenshtein(a, b);
}

const join: Transform<Params, State> = {
  id: "join",
  name: "Join",
  category: "combine",
  priority: 9,
  description: "Combine two connected nodes on matching key column(s).",
  workerRequired: false,
  trainingOnly: false,
  multiInput: true,
  paramsSchema: {
    properties: {
      keyPairs: { type: "keyPairs", label: "Join keys", required: true },
      joinType: {
        type: "select", label: "Join type", default: "inner",
        enum: ["inner", "left", "right", "outer", "anti_left", "anti_right"],
        options: [
          { value: "inner", label: "Only rows that match" },
          { value: "left", label: "All rows of the first table" },
          { value: "right", label: "All rows of the second table" },
          { value: "outer", label: "All rows of both tables" },
          { value: "anti_left", label: "Rows of the first table with no match" },
          { value: "anti_right", label: "Rows of the second table with no match" },
        ],
      },
      fuzzyMatch: { type: "boolean", label: "Fuzzy match keys", default: false },
      fuzzyMethod: { type: "select", label: "Fuzzy method", default: "levenshtein", enum: ["levenshtein", "jaro_winkler"], options: [{ value: "levenshtein", label: "Edit distance (Levenshtein)", hint: "Counts the characters that differ" }, { value: "jaro_winkler", label: "Similar start (Jaro-Winkler)", hint: "Favours names that begin the same way" }] },
      fuzzyThreshold: { type: "number", label: "Fuzzy threshold", minimum: 0, maximum: 10, default: 2 },
      columnConflictResolution: {
        type: "select", label: "On column name conflict", default: "suffix_both",
        enum: ["suffix_both", "prefer_left", "prefer_right", "manual"],
        options: [
          { value: "suffix_both", label: "Rename both: add left and right" },
          { value: "prefer_left", label: "Keep the first table's column" },
          { value: "prefer_right", label: "Keep the second table's column" },
          { value: "manual", label: "I will rename them" },
        ],
      },
      // Edited via the bespoke Join node panel's manual-rename table (a {originalName_side:
      // newName} record keyed by collision, not a list — doesn't map onto any existing generic
      // field type), so this is just a schema placeholder for validation/defaults purposes.
      manualRenames: { type: "string", label: "Manual renames (JSON)", default: "{}" },
    },
    required: ["keyPairs"],
  },

  validateParams(params: Params): string | null {
    if (!params.keyPairs?.length) return "Add at least one key pair.";
    if (params.keyPairs.some((kp) => !kp.left || !kp.right)) return "Every key pair needs both a left and right column.";
    try { joinManualRenames(params.manualRenames); } catch (error) { return (error as Error).message; }
    return null;
  },

  // Not invoked at runtime — multiInput: true routes execution through fitMulti/transformMulti
  // below, via the graph runner (lib/ml/preprocessing/graph/graphRunner.ts). Present only to
  // satisfy the Transform interface's required members.
  fit(): State {
    return {
      rightColumns: [], rightRowCount: 0, exactIndexEntries: [], keyPairs: [], joinType: "inner",
      fuzzyMatch: false, fuzzyThreshold: 2, fuzzyMethod: "levenshtein", columnConflictResolution: "suffix_both",
      manualRenames: {}, fuzzyKeyCandidates: [],
    };
  },
  transform(df: DataFrame): TransformResult {
    return { df, diagnostics: ["skipped, multiInput transform, use fitMulti/transformMulti"] };
  },
  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },

  fitMulti(inputs: DataFrame[], params: Params): State {
    const [, rightDf] = inputs;
    const rightKeys = params.keyPairs.map((kp) => kp.right);
    const idx = rightDf ? buildRightIndex(rightDf, rightKeys) : { rightColumns: [], rightRowCount: 0, exactIndex: new Map<string, number[]>() };
    const fuzzyKeyCandidates = params.fuzzyMatch ? [...idx.exactIndex.keys()].slice(0, FUZZY_CANDIDATE_CAP) : [];
    return {
      rightColumns: idx.rightColumns,
      rightRowCount: idx.rightRowCount,
      exactIndexEntries: [...idx.exactIndex.entries()],
      keyPairs: params.keyPairs,
      joinType: params.joinType,
      fuzzyMatch: params.fuzzyMatch,
      fuzzyThreshold: params.fuzzyThreshold ?? 2,
      fuzzyMethod: params.fuzzyMethod ?? "levenshtein",
      columnConflictResolution: params.columnConflictResolution ?? "suffix_both",
      manualRenames: joinManualRenames(params.manualRenames),
      fuzzyKeyCandidates,
    };
  },

  transformMulti(inputs: DataFrame[], _params: Params, state: State): TransformResult {
    const [df] = inputs;
    const exactIndex = new Map(state.exactIndexEntries);
    const rightRows = columnsToRecords(state.rightColumns, state.rightRowCount);
    const leftKeys = state.keyPairs.map((kp) => kp.left);
    const leftRows = columnsToRecords(df.columns, df.rowCount);

    const leftNames = new Set(df.columns.map((c) => c.name));
    const rightNames = new Set(state.rightColumns.map((c) => c.name));
    const leftOutputNames = df.columns.map((c) => resolveColumnName(c.name, "left", leftNames, rightNames, state.columnConflictResolution, state.manualRenames));
    const rightOutputNames = state.rightColumns.map((c) => resolveColumnName(c.name, "right", leftNames, rightNames, state.columnConflictResolution, state.manualRenames));

    function findMatches(leftRow: Record<string, CellValue>): number[] {
      const key = compositeKey(leftRow, leftKeys);
      if (key === null) return [];
      const exact = exactIndex.get(key);
      if (exact || !state.fuzzyMatch) return exact ?? [];
      let bestKey: string | null = null;
      let bestScore = -Infinity;
      for (const candidate of state.fuzzyKeyCandidates) {
        if (!fuzzyIsMatch(key, candidate, state.fuzzyMethod, state.fuzzyThreshold)) continue;
        const score = fuzzyScore(key, candidate, state.fuzzyMethod);
        if (score > bestScore) { bestScore = score; bestKey = candidate; }
      }
      return bestKey ? exactIndex.get(bestKey) ?? [] : [];
    }

    const outColumns: Column[] = [
      ...df.columns.map((c, i) => ({ name: leftOutputNames[i], type: c.type, values: [] as CellValue[] })),
      ...state.rightColumns.map((c, i) => ({ name: rightOutputNames[i], type: c.type, values: [] as CellValue[] })),
    ].filter((c): c is Column => c.name != null);

    const pushRow = (leftRow: Record<string, CellValue> | null, rightRow: Record<string, CellValue> | null) => {
      let ci = 0;
      for (let i = 0; i < df.columns.length; i++) {
        if (leftOutputNames[i] == null) continue;
        outColumns[ci++].values.push(leftRow ? leftRow[df.columns[i].name] : null);
      }
      for (let i = 0; i < state.rightColumns.length; i++) {
        if (rightOutputNames[i] == null) continue;
        outColumns[ci++].values.push(rightRow ? rightRow[state.rightColumns[i].name] : null);
      }
    };

    const matchedRightIndices = new Set<number>();
    let matchedLeftCount = 0;
    const emitMatchedPairs = state.joinType !== "anti_left" && state.joinType !== "anti_right";
    const emitUnmatchedLeft = state.joinType === "left" || state.joinType === "outer" || state.joinType === "anti_left";
    const emitUnmatchedRight = state.joinType === "right" || state.joinType === "outer" || state.joinType === "anti_right";

    for (const leftRow of leftRows) {
      const matches = findMatches(leftRow);
      matches.forEach((i) => matchedRightIndices.add(i));
      if (matches.length > 0) {
        matchedLeftCount++;
        if (emitMatchedPairs) for (const ri of matches) pushRow(leftRow, rightRows[ri]);
      } else if (emitUnmatchedLeft) {
        pushRow(leftRow, null);
      }
    }

    if (emitUnmatchedRight) {
      for (let ri = 0; ri < rightRows.length; ri++) {
        if (matchedRightIndices.has(ri)) continue; // already emitted via the left-row loop above
        pushRow(null, rightRows[ri]);
      }
    }

    const rowCount = outColumns[0]?.values.length ?? 0;
    const leftDelta = df.rowCount === 0 ? 0 : Math.round(((rowCount - df.rowCount) / df.rowCount) * 1000) / 10;
    const rightDelta = state.rightRowCount === 0 ? 0 : Math.round(((rowCount - state.rightRowCount) / state.rightRowCount) * 1000) / 10;
    const unmatchedLeft = df.rowCount - matchedLeftCount;
    const unmatchedRight = state.rightRowCount - matchedRightIndices.size;
    const diagnostics = [
      `Joined ${df.rowCount} × ${state.rightRowCount} rows → ${rowCount} rows (${matchedLeftCount} left rows matched)`,
      `${matchedLeftCount} left rows matched, ${unmatchedLeft} left rows had no match, ${unmatchedRight} right rows were never used`,
      `row_count_delta_pct: ${leftDelta}% vs left, ${rightDelta}% vs right`,
    ];
    // A join multiplies rows only when a key appears more than once on the OTHER side, so that is what is worth a warning: a left row that matched several right rows
    // (the right table has duplicate keys). Many left rows sharing one right row is an ordinary many-to-one lookup and says nothing.
    if (emitMatchedPairs) {
      const repeated = [...exactIndex.entries()].filter(([, rows]) => rows.length > 1);
      if (repeated.length > 0) {
        const used = repeated.filter(([, rows]) => rows.some((i) => matchedRightIndices.has(i)));
        if (used.length > 0) {
          const shown = used.slice(0, 3).map(([key, rows]) => `${key.split(KEY_PART_SEPARATOR).join(" / ")} (${rows.length}×)`).join(", ");
          diagnostics.push(`Duplicate keys on the right: ${used.length} key${used.length === 1 ? " appears" : "s appear"} more than once (${shown}${used.length > 3 ? ", …" : ""}), so matching rows were repeated and the result has more rows than the left table (fan-out). Remove the duplicates first if each left row should match once.`);
        }
      }
    }

    return { df: { columns: outColumns, rowCount }, diagnostics };
  },

  fitTransformMulti(inputs: DataFrame[], params: Params) {
    const state = this.fitMulti!(inputs, params);
    return { result: this.transformMulti!(inputs, params, state), state };
  },

  describeFit(state: State) {
    return `${state.joinType} join on ${state.keyPairs.map((kp) => `${kp.left}=${kp.right}`).join(", ")} against ${state.rightRowCount} right rows`;
  },
};

registerTransform(join);
export { join };
