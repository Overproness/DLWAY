import { registerFormat } from "../registry";
import type { FormatDescriptor } from "../types";

export const jsonFormat: FormatDescriptor = {
  id: "json",
  label: "JSON",
  category: "tabular",
  datasetKind: "tabular",
  extensions: [".json"],
  mimeTypes: ["application/json"],
  sizeStrategy: "inline",
  parserLocation: "worker",
  workerCategory: "tabular",
  capabilities: { preview: true, fullParse: true, streaming: false },
};

registerFormat(jsonFormat);
