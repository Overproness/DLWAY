// The "insert data" snippet: a starting point for reading the dataset a run is given. Every run
// declares the chosen Data Hub dataset before the script — `hubData` (one object per row),
// `dataHeaders` and `dataName` — so the snippet only has to shape it. The columns that are
// numeric in every row become the features and the last of them the label, as the old toolbar
// button did; a person edits from there.

import { extensionOf } from "./files";

export interface SnippetDataset {
  name: string;
  headers: string[];
  records: Record<string, unknown>[];
}

function isNumeric(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "string" || value.trim() === "") return false;
  return Number.isFinite(Number(value));
}

/** Feature and label columns guessed from the rows: numeric columns, the last one as the label. */
export function guessColumns(dataset: SnippetDataset): { features: string[]; label: string | null } {
  const numeric = dataset.headers.filter((header) => dataset.records.length > 0 && dataset.records.every((record) => isNumeric(record[header])));
  const label = numeric[numeric.length - 1] ?? dataset.headers[dataset.headers.length - 1] ?? null;
  return { features: numeric.filter((header) => header !== label), label };
}

/** Whether a file can take a snippet: JavaScript, TypeScript or Python. */
export function snippetLanguage(path: string): "js" | "python" | null {
  const ext = extensionOf(path);
  if (["js", "jsx", "ts", "tsx"].includes(ext)) return "js";
  if (ext === "py") return "python";
  return null;
}

const quoteJs = (name: string) => JSON.stringify(name);
// Python accepts a JSON string literal as a string literal.
const quotePy = (name: string) => JSON.stringify(name);

export function hubDataSnippet(dataset: SnippetDataset, language: "js" | "python"): string {
  const { features, label } = guessColumns(dataset);
  const size = `${dataset.records.length} rows × ${dataset.headers.length} cols`;
  if (language === "python") {
    return [
      `# Data Hub: ${dataset.name} (${size})`,
      "# hubData is declared before this script runs: one dict per row.",
      `# Columns: ${dataset.headers.join(", ")}`,
      "import pandas as pd",
      "",
      "df = pd.DataFrame(hubData)",
      features.length > 0 ? `X = df[[${features.map(quotePy).join(", ")}]].astype(float).to_numpy()` : "X = df.drop(columns=[df.columns[-1]]).to_numpy()",
      label ? `y = df[${quotePy(label)}].to_numpy()` : "y = df[df.columns[-1]].to_numpy()",
      'print("Dataset shape: X", X.shape, "y", y.shape)',
      "",
    ].join("\n");
  }
  return [
    `// Data Hub: ${dataset.name} (${size})`,
    "// hubData is declared before this script runs: one object per row.",
    `// Columns: ${dataset.headers.join(", ")}`,
    "",
    `const xs = tf.tensor2d(hubData.map((d) => [${features.map((h) => `+d[${quoteJs(h)}]`).join(", ")}]));`,
    `const ys = tf.tensor1d(hubData.map((d) => +d[${quoteJs(label ?? "")}]));`,
    "console.log('Dataset shape, xs:', xs.shape, 'ys:', ys.shape);",
    "",
  ].join("\n");
}
