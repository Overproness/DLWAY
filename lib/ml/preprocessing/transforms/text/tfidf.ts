import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  column: string;
  maxFeatures: number;
  sublinearTf: boolean;
  minDocFreq: number;
  maxDocFreq: number;
  outputPrefix: string;
}
interface State {
  vocab: Record<string, number>;
  idf: number[];
  maxFeatures: number;
  sublinearTf: boolean;
  outputPrefix: string;
}

function tokenizeText(text: string): string[] {
  return text.toLowerCase().split(/\W+/).filter(Boolean);
}

const tfidf: Transform<Params, State> = {
  id: "tfidf-vectorize",
  name: "TF-IDF Vectorization",
  category: "text",
  priority: 9,
  description: "Convert text column to TF-IDF weighted term-frequency sparse matrix.",
  workerRequired: true,
  trainingOnly: false,
  fitsOnTrainRows: true,
  paramsSchema: {
    properties: {
      column: { type: "columns", label: "Text column", required: true, columnRole: "input", acceptedColumnTypes: ["string"], minColumns: 1, maxColumns: 1 },
      maxFeatures: { type: "number", label: "Max vocabulary size", minimum: 1, default: 1000 },
      sublinearTf: { type: "boolean", label: "Sublinear TF (log(1+tf))", default: true },
      minDocFreq: { type: "number", label: "Min document frequency (fraction)", minimum: 0, maximum: 1, default: 0.0 },
      maxDocFreq: { type: "number", label: "Max document frequency (fraction)", minimum: 0, maximum: 1, default: 1.0 },
      outputPrefix: { type: "string", label: "Output column prefix", default: "tfidf" },
    },
    required: ["column"],
  },

  fit(df: DataFrame, params: Params): State {
    const col = df.columns.find(c => c.name === params.column);
    if (!col) return { vocab: {}, idf: [], maxFeatures: params.maxFeatures ?? 1000, sublinearTf: params.sublinearTf ?? true, outputPrefix: params.outputPrefix ?? "tfidf" };

    const N = df.rowCount;
    const minDf = Math.floor((params.minDocFreq ?? 0) * N);
    const maxDf = Math.ceil((params.maxDocFreq ?? 1) * N);

    // Count document frequency per term
    const dfCount = new Map<string, number>();
    for (const v of col.values) {
      if (v == null || typeof v !== "string") continue;
      const terms = new Set(tokenizeText(v));
      for (const t of terms) dfCount.set(t, (dfCount.get(t) ?? 0) + 1);
    }

    // Filter by doc freq thresholds, compute IDF, sort by IDF descending (rarest first)
    const termIdfs: { term: string; idf: number }[] = [];
    for (const [term, df_t] of dfCount) {
      if (df_t < minDf || df_t > maxDf) continue;
      const idfVal = Math.log((1 + N) / (1 + df_t)) + 1;
      termIdfs.push({ term, idf: idfVal });
    }
    termIdfs.sort((a, b) => b.idf - a.idf);
    const maxFeatures = params.maxFeatures ?? 1000;
    const selected = termIdfs.slice(0, maxFeatures);

    const vocab: Record<string, number> = {};
    const idf: number[] = [];
    for (let i = 0; i < selected.length; i++) {
      vocab[selected[i].term] = i;
      idf.push(selected[i].idf);
    }

    return { vocab, idf, maxFeatures, sublinearTf: params.sublinearTf ?? true, outputPrefix: params.outputPrefix ?? "tfidf" };
  },

  transform(df: DataFrame, params: Params, state: State): TransformResult {
    const col = df.columns.find(c => c.name === params.column);
    if (!col) return { df, diagnostics: [`Column "${params.column}" not found`] };

    const { vocab, idf, sublinearTf, outputPrefix } = state;
    const vocabSize = idf.length;
    if (vocabSize === 0) return { df, diagnostics: ["TF-IDF: empty vocabulary"] };

    // Build per-term column arrays
    const termArrays: (number | null)[][] = Array.from({ length: vocabSize }, () =>
      new Array(df.rowCount).fill(0)
    );

    for (let rowIdx = 0; rowIdx < df.rowCount; rowIdx++) {
      const v = col.values[rowIdx];
      if (v == null || typeof v !== "string") continue;
      const tokens = tokenizeText(v);
      const tfMap = new Map<number, number>();
      for (const tok of tokens) {
        const idx = vocab[tok];
        if (idx === undefined) continue;
        tfMap.set(idx, (tfMap.get(idx) ?? 0) + 1);
      }
      for (const [termIdx, tfRaw] of tfMap) {
        const tf = sublinearTf ? Math.log(1 + tfRaw) : tfRaw;
        termArrays[termIdx][rowIdx] = tf * idf[termIdx];
      }
    }

    const existingCols = df.columns.filter(c => c.name !== params.column);
    const newCols = termArrays.map((vals, i) => ({
      name: `${outputPrefix}_${i}`,
      type: "float64" as const,
      values: vals,
    }));

    return {
      df: { ...df, columns: [...existingCols, ...newCols] },
      diagnostics: [`TF-IDF: vocab=${vocabSize}, rows=${df.rowCount}`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },

  describeFit(state: State) {
    return `vocab=${Object.keys(state.vocab).length} terms, max=${state.maxFeatures}`;
  },
};

registerTransform(tfidf);
export { tfidf };
