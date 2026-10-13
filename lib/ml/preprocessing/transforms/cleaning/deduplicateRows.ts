import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";
import { levenshtein } from "../../stringDistance";

interface Params { columns?: string[]; keepFirst: boolean; fuzzy?: boolean; fuzzyThreshold?: number; }
type State = object;

/** Bounds the O(n²) pairwise comparison for fuzzy dedupe — beyond this many distinct row keys,
 *  fuzzy grouping is skipped and dedupe falls back to exact-match only (diagnostics note this). */
const MAX_FUZZY_KEYS = 2000;

function rowKey(df: DataFrame, targetIdx: number[], i: number): string {
  return JSON.stringify(targetIdx.map(ci => df.columns[ci].values[i]));
}

/** Maps each row's exact key to a canonical key — its own key normally, or the first-seen key
 *  in its similarity cluster when fuzzy matching is enabled (Levenshtein below threshold). */
function buildCanonicalKeyMap(exactKeys: string[], threshold: number): Map<string, string> {
  const uniqueKeys = [...new Set(exactKeys)];
  const canonical = new Map<string, string>();
  if (uniqueKeys.length > MAX_FUZZY_KEYS) {
    uniqueKeys.forEach(k => canonical.set(k, k));
    return canonical;
  }
  for (const key of uniqueKeys) {
    let match: string | null = null;
    for (const existing of canonical.values()) {
      if (levenshtein(key, existing) <= threshold) { match = existing; break; }
    }
    canonical.set(key, match ?? key);
  }
  return canonical;
}

/** A value as the example line writes it: in quotes, cut when long, "(empty)" for nothing. */
function exampleValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "(empty)";
  const text = String(v);
  return `\u201c${text.length > 24 ? `${text.slice(0, 23)}\u2026` : text}\u201d`;
}

const deduplicateRows: Transform<Params, State> = {
  id: "deduplicate-rows",
  name: "Record Deduplication",
  category: "cleaning",
  priority: 10,
  description: "Remove duplicate rows based on selected columns, exact match, or fuzzy (near-duplicate) match.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      columns: { type: "multiselect", label: "Columns to check (empty = all)", default: [], columnRole: "input" },
      keepFirst: { type: "boolean", label: "Keep first occurrence", default: true },
      fuzzy: { type: "boolean", label: "Also treat near-identical text as duplicates", default: false, description: "Rows whose chosen columns differ by only a few characters count as the same. Above 2,000 different values it falls back to exact matching, and the result says so." },
      fuzzyThreshold: { type: "number", label: "How many characters may differ", minimum: 1, maximum: 10, default: 2, visibleWhen: { field: "fuzzy", in: [true] } },
    },
  },

  fit(_df: DataFrame, _params: Params): State { return {}; },

  transform(df: DataFrame, params: Params, _state: State): TransformResult {
    const targetIdx = params.columns?.length
      ? params.columns.map(n => df.columns.findIndex(c => c.name === n)).filter(i => i >= 0)
      : df.columns.map((_, i) => i);
    const exactKeys = Array.from({ length: df.rowCount }, (_, i) => rowKey(df, targetIdx, i));
    const canonicalMap = params.fuzzy ? buildCanonicalKeyMap(exactKeys, params.fuzzyThreshold ?? 2) : null;
    const skippedFuzzy = params.fuzzy && new Set(exactKeys).size > MAX_FUZZY_KEYS;

    const keyOf = (i: number) => (canonicalMap ? canonicalMap.get(exactKeys[i])! : exactKeys[i]);
    const mask: boolean[] = new Array(df.rowCount).fill(false);
    if (params.keepFirst) {
      const seen = new Set<string>();
      for (let i = 0; i < df.rowCount; i++) {
        const key = keyOf(i);
        if (!seen.has(key)) { seen.add(key); mask[i] = true; }
      }
    } else {
      // Keep the LAST occurrence of each key: a forward pass overwriting lastIndex per key finds
      // it, then only that index is marked kept — earlier occurrences are dropped, and the survivor
      // stays at its own original position (matching keepFirst's own preserve-original-order style).
      const lastIndex = new Map<string, number>();
      for (let i = 0; i < df.rowCount; i++) lastIndex.set(keyOf(i), i);
      for (const i of lastIndex.values()) mask[i] = true;
    }
    const kept = mask.filter(Boolean).length;
    const columns = df.columns.map(c => ({ ...c, values: c.values.filter((_, i) => mask[i]) }));
    const diagnostics = [`Removed ${df.rowCount - kept} duplicate rows${params.fuzzy ? " (fuzzy)" : ""}`];
    // One real example, so the form says WHICH rows go: the first group that has a row removed, how many times it appears, and which one stays.
    const firstRemoved = mask.indexOf(false);
    if (firstRemoved >= 0) {
      const groupKey = keyOf(firstRemoved);
      const members: number[] = [];
      for (let i = 0; i < df.rowCount; i++) if (keyOf(i) === groupKey) members.push(i);
      const stays = members.find((i) => mask[i]);
      const values = (JSON.parse(exactKeys[stays ?? firstRemoved]) as unknown[]).map(exampleValue).join(" \u00b7 ");
      diagnostics.push(`For example ${values} appears ${members.length.toLocaleString()} times; the ${params.keepFirst ? "first" : "last"} is kept.`);
    }
    if (skippedFuzzy) diagnostics.push(`Too many distinct values for fuzzy grouping, fell back to exact match`);
    return { df: { ...df, columns, rowCount: kept }, diagnostics };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(deduplicateRows);
export { deduplicateRows };
