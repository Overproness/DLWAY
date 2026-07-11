import { registerFormat } from "../registry";
import type { FormatDescriptor } from "../types";

export const jsonlFormat: FormatDescriptor = {
  id: "jsonl",
  label: "JSON Lines",
  category: "tabular",
  datasetKind: "tabular",
  extensions: [".jsonl", ".ndjson"],
  mimeTypes: ["application/x-ndjson"],
  sizeStrategy: "line-cursor",
  parserLocation: "worker",
  workerCategory: "tabular",
  capabilities: { preview: true, fullParse: true, streaming: true },
};

registerFormat(jsonlFormat);
