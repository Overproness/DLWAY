// The text functions as they were before their memory was cut (the sets of documents per word, the phrases of a whole column in one array, the arrays of
// arrays of the topic model), kept word for word as the reference the new ones are held to: they must give exactly the same answers
// (__tests__/text/memoryRewrites.test.ts). Do not "improve" these.
import { chiSquareIndependence } from "../../lib/stats/tests";
import { cleanTokens, ngrams } from "../../lib/text/tokenize";
import { stopwordSet, type StopLanguage } from "../../lib/text/stopwords";
import { makeRandom } from "../../lib/ml/explain/random";
import type { NgramCount, RakePhrase, TermAssociation } from "../../lib/text/keywords";
import type { LdaOptions, TopicModel } from "../../lib/text/topics";

/** RAKE phrases of one text or a whole corpus (join the texts), best score first. */
export function rakeOld(text: string, options: { language?: StopLanguage; minLength?: number; maxWords?: number } = {}): RakePhrase[] {
  const stop = stopwordSet(options.language ?? "en");
  const maxWords = options.maxWords ?? 4;
  const phrases: string[][] = [];
  // Sentence and clause breaks split a phrase, as do stop words.
  for (const part of text.toLowerCase().split(/[.!?,;:\n\r()"“”]+|\s[-–—]\s/)) {
    let current: string[] = [];
    for (const raw of part.split(/\s+/)) {
      const w = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
      if (w === "" || stop.has(w) || /^\p{N}+([.,]\p{N}+)?$/u.test(w) || w.length < (options.minLength ?? 1)) {
        if (current.length) phrases.push(current);
        current = [];
      } else current.push(w);
    }
    if (current.length) phrases.push(current);
  }
  const frequency = new Map<string, number>();
  const degree = new Map<string, number>();
  for (const phrase of phrases) {
    for (const w of phrase) {
      frequency.set(w, (frequency.get(w) ?? 0) + 1);
      degree.set(w, (degree.get(w) ?? 0) + phrase.length - 1);
    }
  }
  // The degree of a word counts itself too: deg(w) = (the words it sits with) + freq(w).
  const wordScore = (w: string): number => ((degree.get(w) ?? 0) + (frequency.get(w) ?? 0)) / (frequency.get(w) ?? 1);
  const scored = new Map<string, RakePhrase>();
  for (const phrase of phrases) {
    if (phrase.length > maxWords) continue;
    const key = phrase.join(" ");
    const existing = scored.get(key);
    if (existing) existing.count++;
    else scored.set(key, { phrase: key, score: phrase.reduce((s, w) => s + wordScore(w), 0), count: 1 });
  }
  return [...scored.values()].sort((a, b) => b.score - a.score || b.count - a.count || (a.phrase < b.phrase ? -1 : 1));
}


/** The most frequent n-grams of a set of texts, after the cleaning steps given. */
export function topNgramsOld(texts: readonly string[], n: number, options: { language?: StopLanguage | null; limit?: number; minCount?: number } = {}): NgramCount[] {
  const counts = new Map<string, { count: number; docs: Set<number> }>();
  texts.forEach((text, d) => {
    const tokens = cleanTokens(text, { stopwords: n === 1 ? options.language ?? null : null, removeNumbers: true, minLength: 2 });
    for (const g of ngrams(tokens, n)) {
      const c = counts.get(g) ?? { count: 0, docs: new Set<number>() };
      c.count++;
      c.docs.add(d);
      counts.set(g, c);
    }
  });
  return [...counts.entries()]
    .map(([ngram, c]) => ({ ngram, count: c.count, documents: c.docs.size }))
    .filter((c) => c.count >= (options.minCount ?? 1))
    .sort((a, b) => b.count - a.count || (a.ngram < b.ngram ? -1 : 1))
    .slice(0, options.limit ?? 50);
}


/** Terms ranked by the chi-squared statistic of "the document has the term" against "the document is in this class" (a 2 × 2 table per term and class, no continuity correction). */
export function chiSquareTermsOld(texts: readonly string[], labels: readonly string[], options: { language?: StopLanguage | null; minDocuments?: number; limit?: number } = {}): TermAssociation[] {
  const classes = [...new Set(labels)];
  const termDocs = new Map<string, Set<number>>();
  texts.forEach((text, d) => {
    for (const t of new Set(cleanTokens(text, { stopwords: options.language ?? null, removeNumbers: true, minLength: 2 }))) {
      const s = termDocs.get(t) ?? new Set<number>();
      s.add(d);
      termDocs.set(t, s);
    }
  });
  const n = texts.length;
  const classSize = new Map(classes.map((c) => [c, labels.filter((l) => l === c).length]));
  const out: TermAssociation[] = [];
  for (const [term, docs] of termDocs) {
    if (docs.size < (options.minDocuments ?? 2)) continue;
    let best: TermAssociation | null = null;
    for (const c of classes) {
      const a = [...docs].filter((d) => labels[d] === c).length; // term, class
      const b = docs.size - a; // term, other class
      const cc = (classSize.get(c) as number) - a; // no term, class
      const dd = n - docs.size - cc; // no term, other
      if (a + b === 0 || cc + dd === 0 || a + cc === 0 || b + dd === 0) continue;
      const r = chiSquareIndependence([[a, b], [cc, dd]]);
      // Only a term that goes with the class more than chance (not one that avoids it).
      if (a / (a + b) <= (classSize.get(c) as number) / n) continue;
      if (!best || r.chiSquare > best.chiSquare) best = { term, class: c, chiSquare: r.chiSquare, p: r.p, precision: a / docs.size };
    }
    if (best) out.push(best);
  }
  return out.sort((x, y) => y.chiSquare - x.chiSquare || (x.term < y.term ? -1 : 1)).slice(0, options.limit ?? 50);
}

/** `documents`: each as its list of words (already cleaned). Words that occur fewer than `minCount` times in all are left out. */
export function fitLdaOld(documents: readonly (readonly string[])[], options: LdaOptions & { minCount?: number } = { topics: 5 }): TopicModel {
  const K = Math.max(1, Math.trunc(options.topics));
  const alpha = options.alpha ?? 50 / K / 10; // a modest prior: documents lean towards few topics
  const beta = options.beta ?? 0.01;
  const iterations = options.iterations ?? 200;
  const random = makeRandom(options.seed ?? 42);
  const counts = new Map<string, number>();
  for (const d of documents) for (const w of d) counts.set(w, (counts.get(w) ?? 0) + 1);
  const vocabulary = [...counts.entries()].filter(([, c]) => c >= (options.minCount ?? 1)).map(([w]) => w).sort();
  const index = new Map(vocabulary.map((w, i) => [w, i]));
  const V = vocabulary.length;
  const docs = documents.map((d) => d.filter((w) => index.has(w)).map((w) => index.get(w) as number));
  const topicOf = docs.map((d) => d.map(() => Math.floor(random() * K)));
  const nDocTopic = docs.map(() => new Array<number>(K).fill(0));
  const nTopicWord = Array.from({ length: K }, () => new Array<number>(V).fill(0));
  const nTopic = new Array<number>(K).fill(0);
  docs.forEach((d, i) => d.forEach((w, n) => {
    const z = topicOf[i][n];
    nDocTopic[i][z]++;
    nTopicWord[z][w]++;
    nTopic[z]++;
  }));
  const weights = new Array<number>(K);
  for (let it = 0; it < iterations; it++) {
    docs.forEach((d, i) => d.forEach((w, n) => {
      const z = topicOf[i][n];
      nDocTopic[i][z]--;
      nTopicWord[z][w]--;
      nTopic[z]--;
      let total = 0;
      for (let k = 0; k < K; k++) {
        total += (nDocTopic[i][k] + alpha) * ((nTopicWord[k][w] + beta) / (nTopic[k] + V * beta));
        weights[k] = total;
      }
      let r = random() * total;
      let next = 0;
      while (next < K - 1 && r > weights[next]) next++;
      topicOf[i][n] = next;
      nDocTopic[i][next]++;
      nTopicWord[next][w]++;
      nTopic[next]++;
    }));
  }
  const topicWord = nTopicWord.map((row, k) => row.map((c) => (c + beta) / (nTopic[k] + V * beta)));
  const docTopic = nDocTopic.map((row, i) => row.map((c) => (c + alpha) / (docs[i].length + K * alpha)));
  let logLikelihood = 0;
  docs.forEach((d, i) => d.forEach((w) => {
    let p = 0;
    for (let k = 0; k < K; k++) p += docTopic[i][k] * topicWord[k][w];
    logLikelihood += Math.log(p);
  }));
  return { topics: K, vocabulary, topicWord, docTopic, logLikelihood };
}

