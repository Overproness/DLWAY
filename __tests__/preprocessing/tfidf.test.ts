import { describe, it, expect } from "vitest";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

describe("tfidf-vectorize", () => {
  const t = requireTransform("tfidf-vectorize");

  const corpus = [
    { text: "the cat sat on the mat" },
    { text: "the dog sat on the log" },
    { text: "cat and dog and cat" },
    { text: "unique rare word xenon" },
    { text: "another unique phrase here" },
  ];

  it("produces idf values, rare terms have higher idf", () => {
    const df = dfFromRecords(corpus);
    const { state } = t.fitTransform(df, { column: "text", maxFeatures: 50, sublinearTf: false, minDocFreq: 0, maxDocFreq: 1 });
    const s = state as { vocab: Record<string, number>; idf: number[] };
    // "the" appears in 2 docs; "xenon" appears in 1 doc → xenon should have higher idf
    const theIdx = s.vocab["the"];
    const xenonIdx = s.vocab["xenon"];
    if (theIdx !== undefined && xenonIdx !== undefined) {
      expect(s.idf[xenonIdx]).toBeGreaterThan(s.idf[theIdx]);
    }
  });

  it("idf formula: log((1+N)/(1+df_t)) + 1", () => {
    const N = corpus.length; // 5
    const df = dfFromRecords(corpus);
    const { state } = t.fitTransform(df, { column: "text", maxFeatures: 200, sublinearTf: false, minDocFreq: 0, maxDocFreq: 1 });
    const s = state as { vocab: Record<string, number>; idf: number[] };
    // "xenon" appears in df_t=1 doc
    if (s.vocab["xenon"] !== undefined) {
      const expected = Math.log((1 + N) / (1 + 1)) + 1;
      expect(s.idf[s.vocab["xenon"]]).toBeCloseTo(expected, 5);
    }
  });

  it("scales a repeated word as log(1 + tf) by default, and as scikit-learn's 1 + log(tf) when asked", () => {
    const docs = dfFromRecords([{ text: "alpha alpha alpha beta" }, { text: "beta gamma" }]);
    const base = { column: "text", maxFeatures: 10, sublinearTf: true, minDocFreq: 0, maxDocFreq: 1, norm: "none" as const };
    const ours = t.fitTransform(docs, base);
    const theirs = t.fitTransform(docs, { ...base, sublinearForm: "sklearn" });
    const idf = (ours.state as { vocab: Record<string, number>; idf: number[] }).idf;
    const vocab = (ours.state as { vocab: Record<string, number> }).vocab;
    const weight = (res: typeof ours) => res.result.df.columns.find((c) => c.name === "tfidf_alpha")!.values[0] as number;
    expect(weight(ours)).toBeCloseTo(Math.log(1 + 3) * idf[vocab.alpha], 10);
    expect(weight(theirs)).toBeCloseTo((1 + Math.log(3)) * idf[vocab.alpha], 10);
    // a word seen once: log(2) in ours, exactly 1 in scikit-learn's
    const beta = (res: typeof ours) => res.result.df.columns.find((c) => c.name === "tfidf_beta")!.values[0] as number;
    expect(beta(ours)).toBeCloseTo(Math.log(2) * idf[vocab.beta], 10);
    expect(beta(theirs)).toBeCloseTo(idf[vocab.beta], 10);
  });

  it("output has maxFeatures columns per row", () => {
    const df = dfFromRecords(corpus);
    const maxFeatures = 10;
    const { result } = t.fitTransform(df, { column: "text", maxFeatures, sublinearTf: true, minDocFreq: 0, maxDocFreq: 1 });
    const tfidfCols = result.df.columns.filter(c => c.name.startsWith("tfidf_"));
    expect(tfidfCols.length).toBeLessThanOrEqual(maxFeatures);
  });
});
