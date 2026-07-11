import { registerFormat } from "../registry";
import type { FormatDescriptor } from "../types";

export const csvFormat: FormatDescriptor = {
  id: "csv",
  label: "CSV",
  category: "tabular",
  datasetKind: "tabular",
  extensions: [".csv"],
  mimeTypes: ["text/csv"],
  sizeStrategy: "line-cursor",
  parserLocation: "worker",
  workerCategory: "tabular",
  capabilities: { preview: true, fullParse: true, streaming: true },
};

registerFormat(csvFormat);
