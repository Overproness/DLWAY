/** Task phrases are attached to real definitions, never synthetic executable results. */
export const TOOL_ALIASES: Readonly<Record<string, readonly string[]>> = {
  "impute-statistic": ["fill missing values", "replace blanks", "mean median mode", "imputation"],
  "impute-constant": ["fill missing values", "replace blanks", "fill null", "fixed replacement"],
  "impute-model": ["fill missing values", "predict missing values"],
  "drop-missing-rows": ["remove empty rows", "drop null", "delete missing values"],
  "deduplicate-rows": ["remove repeated rows", "deduplicate", "unique rows", "remove duplicates"],
  join: ["join tables", "merge tables", "lookup", "combine tables", "vlookup"],
  union: ["append tables", "stack tables", "combine rows", "concatenate"],
  "standardize-values": ["standardise values", "standardize", "clean spelling"],
  "z-score-standardization": ["standardise", "standardize", "standard scaler", "z score"],
  "min-max-scaling": ["normalize numbers", "normalise", "rescale", "minmax"],
  "one-hot-encode": ["one hot encoding", "dummy variables", "categorical encoding", "ohe"],
  "aggregate-group-by": ["group rows", "summarise", "summarize", "sum by group", "pivot table"],
  "filter-rows": ["keep matching rows", "remove matching rows", "where"],
  "sort-rows": ["order rows", "order by", "ascending", "descending"],
  "cast-type": ["change column type", "convert numbers", "convert date"],
  "derive-column": ["add column", "add new column", "adding new column", "create column", "custom column", "calculated column", "formula column"],
  "derive-columns": ["add multiple columns", "calculated columns", "custom columns"],
  "conditional-column": ["if else column", "conditional column", "add conditional column"],
  "index-column": ["add index", "row number", "index column"],
  "image-resize": ["image preprocessing", "resize images", "image dimensions"],
  "image-normalize": ["normalize images", "normalise images", "image preprocessing"],
  "image-augment": ["image augmentation", "augment images", "training image variations"],
  "image-quality-check": ["image quality", "check images"],
  "resample-waveform": ["audio preprocessing", "resample audio", "audio sample rate"],
  "mel-spectrogram": ["audio preprocessing", "mel spectrogram", "audio features", "spectrogram"],
  "normalize-case": ["capitalisation", "capitalization", "uppercase", "lowercase"],
  dense: ["fully connected layer", "linear layer", "fc"],
  conv2d: ["convolution", "cnn", "image layer"],
  lstm: ["long short term memory", "recurrent network", "rnn"],
  bar: ["bar chart", "compare categories"],
  line: ["line chart", "trend over time"],
  scatter: ["scatter plot", "correlation chart"],
};

export function toolAliases(id: string, title: string): string[] {
  const words = title.replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter(Boolean);
  const abbreviation = words.length > 1 ? words.map(word => word[0]).join("") : "";
  return [...(TOOL_ALIASES[id] ?? []), id.replace(/[-_.:]/g, " "), title.replace(/standardiz/gi, "standardis"), ...(abbreviation.length > 1 ? [abbreviation] : [])];
}
