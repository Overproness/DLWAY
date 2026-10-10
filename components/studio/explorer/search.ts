// Find and replace across the project's files. Pure, so the Search panel and the tests share it.

export interface SearchOptions {
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export interface SearchMatch {
  fileName: string;
  lineNumber: number;
  lineContent: string;
  matchStart: number;
  matchEnd: number;
}

export type SearchOutcome =
  | { ok: true; matches: SearchMatch[]; fileCount: number }
  | { ok: false; error: string };

/** A global RegExp for the query, or the reason it is not one. */
export function searchPattern(query: string, options: SearchOptions): RegExp | string {
  let pattern = options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (options.wholeWord) pattern = `\\b${pattern}\\b`;
  try {
    return new RegExp(pattern, options.matchCase ? "g" : "gi");
  } catch (error) {
    return error instanceof Error ? error.message : "Not a valid regular expression";
  }
}

/** Every match of the query in every file, line by line. A pattern that can match nothing but the
 *  empty string is left out, so `.*?` does not list every line. Capped at `limit` matches. */
export function searchFiles(files: Record<string, string>, query: string, options: SearchOptions, limit = 5000): SearchOutcome {
  if (!query) return { ok: true, matches: [], fileCount: 0 };
  const regex = searchPattern(query, options);
  if (typeof regex === "string") return { ok: false, error: regex };
  const matches: SearchMatch[] = [];
  const fileSet = new Set<string>();
  for (const [fileName, content] of Object.entries(files)) {
    const lines = content.split("\n");
    for (let i = 0; i < lines.length && matches.length < limit; i++) {
      const line = lines[i];
      regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(line)) !== null) {
        if (match[0].length === 0) {
          regex.lastIndex++;
          if (regex.lastIndex > line.length) break;
          continue;
        }
        matches.push({ fileName, lineNumber: i + 1, lineContent: line, matchStart: match.index, matchEnd: match.index + match[0].length });
        fileSet.add(fileName);
        if (matches.length >= limit) break;
      }
    }
  }
  return { ok: true, matches, fileCount: fileSet.size };
}

/** The files with every match replaced, only those that changed, and how many replacements. */
export function replaceInFiles(
  files: Record<string, string>,
  query: string,
  replacement: string,
  options: SearchOptions,
  only?: ReadonlySet<string>,
): { files: Record<string, string>; count: number; fileCount: number } {
  const regex = searchPattern(query, options);
  if (!query || typeof regex === "string") return { files: {}, count: 0, fileCount: 0 };
  const changed: Record<string, string> = {};
  let count = 0;
  for (const [fileName, content] of Object.entries(files)) {
    if (only && !only.has(fileName)) continue;
    let here = 0;
    const next = content.replace(regex, (whole: string, ...rest: unknown[]) => {
      if (whole.length === 0) return whole;
      here++;
      // A regex search keeps its $1 groups in the replacement, as the find widget does.
      if (!options.regex) return replacement;
      // The captured groups come first; the match's offset (a number) follows them.
      const groups = rest.slice(0, rest.findIndex((value) => typeof value === "number")) as (string | undefined)[];
      return replacement.replace(/\$(\d+|&)/g, (token, ref: string) => (ref === "&" ? whole : (groups[Number(ref) - 1] ?? token)));
    });
    if (here > 0) {
      changed[fileName] = next;
      count += here;
    }
  }
  return { files: changed, count, fileCount: Object.keys(changed).length };
}

/** Matches grouped by file, in the order the files first match. */
export function groupMatches(matches: SearchMatch[]): [string, SearchMatch[]][] {
  const groups = new Map<string, SearchMatch[]>();
  for (const match of matches) {
    const list = groups.get(match.fileName);
    if (list) list.push(match);
    else groups.set(match.fileName, [match]);
  }
  return [...groups.entries()];
}
