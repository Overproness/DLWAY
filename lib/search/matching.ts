import type { SearchDocument, SearchFilter, SearchResult } from "./types";

export function normalize(value: string): string {
  return value.replace(/([\p{Ll}\d])([\p{Lu}])/gu, "$1 $2").normalize("NFKD")
    .replace(/\p{M}/gu, "").toLocaleLowerCase("en-US")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

export function queryTerms(query: string): { value: string; phrase: boolean }[] {
  return Array.from(query.matchAll(/"([^"]+)"|([^\s"]+)/g)).flatMap(match => match[1]
    ? [{ value: normalize(match[1]), phrase: true }]
    : normalize(match[2]).split(" ").map(value => ({ value, phrase: false })))
    .filter(term => term.value.length > 0);
}

/** Bounded Damerau–Levenshtein, including adjacent transpositions. */
export function withinEdits(a: string, b: string, limit: number): boolean {
  if (Math.abs(a.length - b.length) > limit) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  let beforePrevious = previous;
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    let minimum = i;
    for (let j = 1; j <= b.length; j++) {
      let value = Math.min(previous[j] + 1, next[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, beforePrevious[j - 2] + 1);
      next.push(value);
      minimum = Math.min(minimum, value);
    }
    if (minimum > limit) return false;
    beforePrevious = previous;
    previous = next;
  }
  return previous[b.length] <= limit;
}

export function indexDocument(document: SearchDocument) {
  const title = normalize(document.title);
  const aliases = (document.aliases ?? []).map(normalize);
  const metadata = [document.description ?? "", document.location ?? "", ...(document.fields ?? [])].map(normalize);
  return { document, title, aliases, metadata, words: [...new Set([title, ...aliases, ...metadata].flatMap(field => field.split(" ")).filter(Boolean))] };
}

export function compareResults(a: SearchResult, b: SearchResult): number {
  return a.tier - b.tier || b.score - a.score || a.document.title.localeCompare(b.document.title, "en") || a.document.id.localeCompare(b.document.id, "en");
}

export function rankDocuments(index: Iterable<ReturnType<typeof indexDocument>>, query: string, filter: SearchFilter = "all"): SearchResult[] {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const full = terms.map(term => term.value).join(" ");
  const results: SearchResult[] = [];
  const fuzzyCache = new Map<string, Map<string, boolean>>();
  for (const entry of index) {
    if (filter !== "all" && entry.document.kind !== ({ modules: "module", tools: "tool", settings: "setting" } as const)[filter]) continue;
    const exactTask = entry.aliases.includes(full);
    let tier = entry.title === full ? 0 : exactTask ? 1 : 2;
    const matched = terms.every(term => {
      if (term.phrase ? entry.title.includes(term.value) : entry.title.split(" ").some(word => word.startsWith(term.value))) return true;
      if (entry.aliases.some(alias => alias.includes(term.value))) { if (!exactTask) tier = Math.max(tier, 3); return true; }
      if (entry.metadata.some(field => field.includes(term.value))) { tier = Math.max(tier, 4); return true; }
      const tolerance = term.value.length < 4 ? 0 : term.value.length < 8 ? 1 : 2;
      if (!term.phrase && tolerance && entry.words.some(word => {
        const cache = fuzzyCache.get(term.value) ?? new Map<string, boolean>();
        fuzzyCache.set(term.value, cache);
        if (!cache.has(word)) cache.set(word, withinEdits(term.value, word, tolerance));
        return cache.get(word);
      })) { tier = 5; return true; }
      return false;
    });
    if (matched) results.push({ document: entry.document, destination: entry.document.destination, tier, score: (entry.document.kind === "module" ? 2 : 0) + (entry.title.startsWith(full) ? 1 : 0) });
  }
  return results.sort(compareResults);
}

/** Ranges in the original display text; folding accents must preserve offsets. */
export function highlightRanges(text: string, query: string): [number, number][] {
  const folded: string[] = [], offsets: number[] = [];
  let offset = 0;
  for (const char of text) {
    const value = char.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase("en-US");
    for (const unit of value) { folded.push(unit); offsets.push(offset); }
    offset += char.length;
  }
  const plain = folded.join("");
  const ranges: [number, number][] = [];
  for (const term of queryTerms(query)) {
    let at = plain.indexOf(term.value);
    while (at >= 0) {
      ranges.push([offsets[at], (offsets[at + term.value.length - 1] ?? at) + 1]);
      at = plain.indexOf(term.value, at + term.value.length);
    }
  }
  return ranges.sort((a, b) => a[0] - b[0]).reduce<[number, number][]>((merged, range) => {
    const previous = merged.at(-1);
    if (previous && range[0] <= previous[1]) previous[1] = Math.max(previous[1], range[1]);
    else merged.push([...range]);
    return merged;
  }, []);
}
