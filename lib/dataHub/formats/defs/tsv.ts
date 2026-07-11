import { registerFormat } from "../registry";
import type { FormatDescriptor } from "../types";

export const tsvFormat: FormatDescriptor = {
  id: "tsv",
  label: "TSV",
  category: "tabular",
  datasetKind: "tabular",
  extensions: [".tsv"],
  mimeTypes: ["text/tab-separated-values"],
  sizeStrategy: "line-cursor",
  parserLocation: "worker",
  workerCategory: "tabular",
  capabilities: { preview: true, fullParse: true, streaming: true },
};

registerFormat(tsvFormat);
