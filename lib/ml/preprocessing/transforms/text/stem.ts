import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  column: string;
  algorithm: "porter" | "simple";
  outputFormat: "joined" | "array-json";
}
interface State { algorithm: string; outputFormat: string; }

// ---- Porter Stemmer (pure TypeScript) ----
// Based on the algorithm by M.F. Porter (1980)

function isConsonant(word: string, i: number): boolean {
  const c = word[i];
  if (c === "a" || c === "e" || c === "i" || c === "o" || c === "u") return false;
  if (c === "y") return i === 0 ? true : !isConsonant(word, i - 1);
  return true;
}

function measure(stem: string): number {
  // m = number of VC sequences
  let m = 0;
  let i = 0;
  const n = stem.length;
  while (i < n && isConsonant(stem, i)) i++;
  while (i < n) {
    while (i < n && !isConsonant(stem, i)) i++;
    while (i < n && isConsonant(stem, i)) { i++; m++; }
  }
  return m;
}

function hasVowel(stem: string): boolean {
  for (let i = 0; i < stem.length; i++) if (!isConsonant(stem, i)) return true;
  return false;
}

function endsWithDouble(stem: string): boolean {
  const n = stem.length;
  return n >= 2 && stem[n - 1] === stem[n - 2] && isConsonant(stem, n - 1);
}

function endsWithCVC(stem: string): boolean {
  const n = stem.length;
  if (n < 3) return false;
  const last = stem[n - 1];
  return isConsonant(stem, n - 1) && !isConsonant(stem, n - 2) && isConsonant(stem, n - 3)
    && last !== "w" && last !== "x" && last !== "y";
}

function replaceIfEnds(word: string, suffix: string, replacement: string, condition?: (stem: string) => boolean): string | null {
  if (!word.endsWith(suffix)) return null;
  const stem = word.slice(0, word.length - suffix.length);
  if (condition && !condition(stem)) return null;
  return stem + replacement;
}

function step1a(word: string): string {
  return replaceIfEnds(word, "sses", "ss")
    ?? replaceIfEnds(word, "ies", "i")
    ?? replaceIfEnds(word, "ss", "ss")
    ?? replaceIfEnds(word, "s", "")
    ?? word;
}

function step1b(word: string): string {
  const r1 = replaceIfEnds(word, "eed", "ee", s => measure(s) > 0);
  if (r1 !== null) return r1;
  const r2 = replaceIfEnds(word, "ed", "", hasVowel);
  const r3 = replaceIfEnds(word, "ing", "", hasVowel);
  const result = r2 ?? r3 ?? word;
  if (result === word) return word;
  // Post-processing after ed/ing removal
  if (result.endsWith("at") || result.endsWith("bl") || result.endsWith("iz")) return result + "e";
  if (endsWithDouble(result)) {
    const last = result[result.length - 1];
    if (last !== "l" && last !== "s" && last !== "z") return result.slice(0, -1);
  }
  if (measure(result) === 1 && endsWithCVC(result)) return result + "e";
  return result;
}

function step1c(word: string): string {
  return replaceIfEnds(word, "y", "i", hasVowel) ?? word;
}

const step2Map: [string, string][] = [
  ["ational", "ate"], ["tional", "tion"], ["enci", "ence"], ["anci", "ance"],
  ["izer", "ize"], ["abli", "able"], ["alli", "al"], ["entli", "ent"],
  ["eli", "e"], ["ousli", "ous"], ["ization", "ize"], ["ation", "ate"],
  ["ator", "ate"], ["alism", "al"], ["iveness", "ive"], ["fulness", "ful"],
  ["ousness", "ous"], ["aliti", "al"], ["iviti", "ive"], ["biliti", "ble"],
];

function step2(word: string): string {
  for (const [suf, rep] of step2Map) {
    const r = replaceIfEnds(word, suf, rep, s => measure(s) > 0);
    if (r !== null) return r;
  }
  return word;
}

const step3Map: [string, string][] = [
  ["icate", "ic"], ["ative", ""], ["alize", "al"], ["iciti", "ic"],
  ["ical", "ic"], ["ful", ""], ["ness", ""],
];

function step3(word: string): string {
  for (const [suf, rep] of step3Map) {
    const r = replaceIfEnds(word, suf, rep, s => measure(s) > 0);
    if (r !== null) return r;
  }
  return word;
}

const step4Map: string[] = [
  "al", "ance", "ence", "er", "ic", "able", "ible", "ant", "ement",
  "ment", "ent", "ou", "ism", "ate", "iti", "ous", "ive", "ize",
];

function step4(word: string): string {
  if (word.endsWith("ion")) {
    const stem = word.slice(0, -3);
    if (measure(stem) > 1 && (stem.endsWith("s") || stem.endsWith("t"))) return stem;
  }
  for (const suf of step4Map) {
    const r = replaceIfEnds(word, suf, "", s => measure(s) > 1);
    if (r !== null) return r;
  }
  return word;
}

function step5a(word: string): string {
  const r1 = replaceIfEnds(word, "e", "", s => measure(s) > 1);
  if (r1 !== null) return r1;
  return replaceIfEnds(word, "e", "", s => measure(s) === 1 && !endsWithCVC(s)) ?? word;
}

function step5b(word: string): string {
  if (measure(word) > 1 && endsWithDouble(word) && word.endsWith("l")) return word.slice(0, -1);
  return word;
}

function porterStem(word: string): string {
  if (word.length <= 2) return word;
  const w = word.toLowerCase();
  return step5b(step5a(step4(step3(step2(step1c(step1b(step1a(w))))))));
}

function simpleStem(word: string): string {
  const w = word.toLowerCase();
  if (w.endsWith("ing")) return w.slice(0, -3) || w;
  if (w.endsWith("tion") || w.endsWith("sion")) return w.slice(0, -4) || w;
  if (w.endsWith("ness") || w.endsWith("ment")) return w.slice(0, -4) || w;
  if (w.endsWith("ed")) return w.slice(0, -2) || w;
  if (w.endsWith("er") || w.endsWith("ly")) return w.slice(0, -2) || w;
  if (w.endsWith("s") && w.length > 3 && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

// ---- Transform ----

const stem: Transform<Params, State> = {
  id: "stem",
  name: "Stemming / Lemmatization",
  category: "text",
  priority: 9,
  description: "Reduce words to their stem form using the Porter stemmer or a simple suffix-stripping algorithm.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      column: { type: "columns", label: "Text column (space-separated or JSON array)", required: true, columnRole: "input", acceptedColumnTypes: ["string"], minColumns: 1, maxColumns: 1 },
      algorithm: { type: "select", label: "Algorithm", enum: ["porter", "simple"], default: "porter" },
      outputFormat: { type: "select", label: "Output format", enum: ["joined", "array-json"], default: "joined" },
    },
    required: ["column"],
  },

  fit(_df: DataFrame, params: Params): State {
    return { algorithm: params.algorithm ?? "porter", outputFormat: params.outputFormat ?? "joined" };
  },

  transform(df: DataFrame, params: Params, state: State): TransformResult {
    const col = df.columns.find(c => c.name === params.column);
    if (!col) return { df, diagnostics: [`Column "${params.column}" not found`] };
    const stemFn = state.algorithm === "porter" ? porterStem : simpleStem;
    const values = col.values.map(v => {
      if (v == null || typeof v !== "string") return v;
      let tokens: string[];
      try { tokens = v.startsWith("[") ? JSON.parse(v) as string[] : v.split(/\s+/).filter(Boolean); }
      catch { tokens = v.split(/\s+/).filter(Boolean); }
      const stemmed = tokens.map(stemFn);
      return state.outputFormat === "array-json" ? JSON.stringify(stemmed) : stemmed.join(" ");
    });
    return {
      df: { ...df, columns: df.columns.map(c => c.name === params.column ? { ...c, values } : c) },
      diagnostics: [`Stemmed with ${state.algorithm} algorithm`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(stem);
export { stem, porterStem };
