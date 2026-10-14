// Combining many files into one table: a folder of monthly extracts, a wildcard such as 2024-*.csv, files whose columns drifted (one with an extra column, one that renamed a column), a column that names the file each row came
// from, and the months that are missing from a series of files. What Power Query's "Combine files", Tableau's wildcard union and KNIME's list-files loops do.

import type { CellValue, Column, ColumnType, DataFrame } from "../../ml/preprocessing/types";
import { quoteIdent, quoteLiteral } from "../engine/sql";

export interface CombinePart {
  /** The file's path or name. */
  source: string;
  df: DataFrame;
  /** When the file was last changed (ISO text), for a "modified" column. */
  modified?: string;
}

export interface CombineOptions {
  /** Columns are lined up by name (default) or by position. */
  by?: "name" | "position";
  /** The column that says which file a row came from, and what it holds. `false` for none. */
  sourceColumn?: string | false;
  sourceAs?: "name" | "path" | "stem";
  /** A column with the date each file was changed. */
  modifiedColumn?: string;
  /** Names that are the same column written differently: `{ amount: ["amt", "total"] }`, or "auto" to match names that differ only in case, spaces and punctuation or by one letter. */
  merge?: Record<string, string[]> | "auto";
}

export interface CombineReport {
  /** The columns of the result, in order. */
  columns: string[];
  /** Per file: columns it has that the first file does not, columns it lacks (filled with nulls), and names it was mapped from. */
  files: { source: string; extra: string[]; missing: string[]; renamed: Record<string, string>; rows: number }[];
}

const baseName = (p: string): string => p.replace(/\\/g, "/").split("/").pop() ?? p;
const stem = (p: string): string => baseName(p).replace(/\.[^.]+$/, "");
const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

function widen(types: ColumnType[]): ColumnType {
  const set = new Set(types.filter((t) => t !== "unknown"));
  if (set.size === 0) return "string";
  if (set.size === 1) return [...set][0];
  if ([...set].every((t) => t === "int64" || t === "float64")) return "float64";
  return "string";
}

export function combineTables(parts: CombinePart[], options: CombineOptions = {}): { df: DataFrame; report: CombineReport } {
  const by = options.by ?? "name";
  const report: CombineReport = { columns: [], files: [] };
  if (parts.length === 0) return { df: { rowCount: 0, columns: [] }, report };

  // Which canonical name each file's column is mapped to.
  const canonical: string[] = [];
  const mapName = (file: CombinePart, name: string, known: string[]): string => {
    if (known.includes(name)) return name;
    if (options.merge && options.merge !== "auto") {
      for (const [target, aliases] of Object.entries(options.merge)) if (aliases.includes(name) || target === name) return target;
    }
    if (options.merge === "auto") {
      const s = squash(name);
      const hit = known.find((k) => squash(k) === s) ?? known.find((k) => distance(squash(k), s) <= 1 && s.length > 3);
      if (hit) return hit;
    }
    void file;
    return name;
  };

  const mapped = parts.map((p) => {
    if (by === "position") {
      const first = parts[0].df.columns.map((c) => c.name);
      return p.df.columns.map((c, i) => ({ source: c.name, target: first[i] ?? c.name, col: c }));
    }
    const out = p.df.columns.map((c) => {
      const target = mapName(p, c.name, canonical);
      if (!canonical.includes(target)) canonical.push(target);
      return { source: c.name, target, col: c };
    });
    return out;
  });
  if (by === "position") for (const c of parts[0].df.columns) canonical.push(c.name);
  for (const m of mapped) for (const c of m) if (!canonical.includes(c.target)) canonical.push(c.target);

  const firstCols = new Set(mapped[0].map((m) => m.target));
  const total = parts.reduce((n, p) => n + p.df.rowCount, 0);
  const columns: Column[] = [];
  if (options.sourceColumn !== false) {
    const name = options.sourceColumn ?? "source_file";
    const as = options.sourceAs ?? "name";
    columns.push({ name, type: "string", values: parts.flatMap((p) => Array.from({ length: p.df.rowCount }, () => (as === "path" ? p.source : as === "stem" ? stem(p.source) : baseName(p.source)))) });
  }
  if (options.modifiedColumn) columns.push({ name: options.modifiedColumn, type: "string", values: parts.flatMap((p) => Array.from({ length: p.df.rowCount }, () => p.modified ?? null)) });
  for (const name of canonical) {
    const types: ColumnType[] = [];
    const values: CellValue[] = [];
    mapped.forEach((m, k) => {
      const hit = m.find((x) => x.target === name);
      if (hit) {
        types.push(hit.col.type);
        values.push(...hit.col.values);
      } else values.push(...Array.from({ length: parts[k].df.rowCount }, () => null));
    });
    columns.push({ name, type: widen(types), values });
  }
  report.columns = canonical;
  report.files = parts.map((p, k) => {
    const have = new Set(mapped[k].map((m) => m.target));
    const renamed = Object.fromEntries(mapped[k].filter((m) => m.source !== m.target).map((m) => [m.source, m.target]));
    return { source: p.source, extra: [...have].filter((c) => !firstCols.has(c)), missing: canonical.filter((c) => !have.has(c)), renamed, rows: p.df.rowCount };
  });
  return { df: { rowCount: total, columns }, report };
}

// ---- matching files ---------------------------------------------------------------------------------------------------------------------------------------

/** A file-name pattern as a regular expression: * is anything within a folder, ** anything across folders, ? one character. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i++;
        if (glob[i + 1] === "/") i++;
      } else re += "[^/]*";
    } else if (ch === "?") re += "[^/]";
    else re += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "i");
}

/** The paths that match a pattern; a pattern without a folder matches names in any folder when `recursive` is on. */
export function matchFiles(paths: string[], glob: string, options: { recursive?: boolean } = {}): string[] {
  const re = globToRegExp(glob.replace(/\\/g, "/"));
  return paths.filter((p) => {
    const path = p.replace(/\\/g, "/");
    if (re.test(path)) return true;
    return options.recursive === true && !glob.includes("/") && re.test(baseName(path));
  });
}

/** The months (or days, or years) that fall between the first and last file of a series and have no file: ["2022-07"] when 2022-06 and 2022-08 are there. */
export function missingPartitions(names: string[], options: { pattern?: RegExp; unit?: "month" | "day" | "year" } = {}): string[] {
  const unit = options.unit ?? "month";
  const re = options.pattern ?? (unit === "month" ? /(\d{4})-(\d{2})/ : unit === "year" ? /(\d{4})/ : /(\d{4})-(\d{2})-(\d{2})/);
  const stamps = names
    .map((n) => re.exec(n))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ y: +m[1], m: m[2] ? +m[2] : 1, d: m[3] ? +m[3] : 1 }));
  if (stamps.length === 0) return [];
  const key = (s: { y: number; m: number; d: number }): string => (unit === "year" ? `${s.y}` : unit === "month" ? `${s.y}-${String(s.m).padStart(2, "0")}` : `${s.y}-${String(s.m).padStart(2, "0")}-${String(s.d).padStart(2, "0")}`);
  const have = new Set(stamps.map(key));
  const time = (s: { y: number; m: number; d: number }): number => Date.UTC(s.y, s.m - 1, s.d);
  const sorted = [...stamps].sort((a, b) => time(a) - time(b));
  const out: string[] = [];
  const cur = new Date(time(sorted[0]));
  const end = time(sorted[sorted.length - 1]);
  while (cur.getTime() <= end) {
    const k = key({ y: cur.getUTCFullYear(), m: cur.getUTCMonth() + 1, d: cur.getUTCDate() });
    if (!have.has(k)) out.push(k);
    if (unit === "year") cur.setUTCFullYear(cur.getUTCFullYear() + 1);
    else if (unit === "month") cur.setUTCMonth(cur.getUTCMonth() + 1);
    else cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

/** The DuckDB statement that reads many CSV files as one table, lining columns up by name and adding the file each row came from. */
export function readCsvFilesSql(files: string[], options: { unionByName?: boolean; filename?: string | boolean; reader?: "csv" | "parquet" | "json" } = {}): string {
  const list = `[${files.map(quoteLiteral).join(", ")}]`;
  const reader = options.reader ?? "csv";
  const args = [list];
  if (options.unionByName !== false) args.push("union_by_name = true");
  if (options.filename) args.push(`filename = ${typeof options.filename === "string" ? quoteLiteral(options.filename) : "true"}`);
  const fn = reader === "csv" ? "read_csv" : reader === "parquet" ? "read_parquet" : "read_json_auto";
  void quoteIdent;
  return `${fn}(${args.join(", ")})`;
}
