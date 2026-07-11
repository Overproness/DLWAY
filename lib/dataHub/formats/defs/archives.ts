import { registerFormat } from "../registry";
import type { FormatDescriptor } from "../types";

export const gzipFormat: FormatDescriptor = {
  id: "gzip",
  label: "Gzip",
  category: "archive",
  datasetKind: "tabular", // re-dispatches to whatever the decompressed content turns out to be
  extensions: [".gz"],
  mimeTypes: ["application/gzip"],
  magic: [{ offset: 0, bytes: [0x1f, 0x8b] }],
  sizeStrategy: "blob-reference",
  parserLocation: "worker",
  workerCategory: "archive",
  capabilities: { preview: false, fullParse: true, streaming: false },
};

export const zipFormat: FormatDescriptor = {
  id: "zip",
  label: "ZIP Archive",
  category: "archive",
  datasetKind: "tabular",
  extensions: [".zip"],
  mimeTypes: ["application/zip"],
  magic: [{ offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04] }],
  sizeStrategy: "blob-reference",
  parserLocation: "worker",
  workerCategory: "archive",
  capabilities: { preview: false, fullParse: true, streaming: false },
};

export const tarFormat: FormatDescriptor = {
  id: "tar",
  label: "TAR Archive",
  category: "archive",
  datasetKind: "tabular",
  extensions: [".tar"],
  mimeTypes: ["application/x-tar"],
  magic: [{ offset: 257, bytes: [0x75, 0x73, 0x74, 0x61, 0x72] }], // "ustar"
  sizeStrategy: "blob-reference",
  parserLocation: "worker",
  workerCategory: "archive",
  capabilities: { preview: false, fullParse: true, streaming: false },
};

registerFormat(gzipFormat);
registerFormat(zipFormat);
registerFormat(tarFormat);
