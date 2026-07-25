export type ParseStage = "reading" | "indexing" | "parsing" | "extracting";
export type ProgressUnit = "bytes" | "rows" | "entries";

export interface ParseTextOptions {
  delimiter?: string;
  recordPath?: string;
  fileName?: string; // used by document-row formats (rtf/srt/vtt/markdown) for doc_id/source_file
}

export interface ParseBinaryOptions {
  sheetName?: string; // xlsx
  tableName?: string; // sqlite
  query?: string; // sqlite (read-only SELECT)
  rowLimit?: number; // parquet / arrow / avro / sqlite
  fileName?: string; // used by document-row formats (pdf/docx) for doc_id/source_file
}

export type ParseRequest =
  | { type: "index"; id: string; file: File }
  | { type: "parse-text"; id: string; text: string; formatId: string; options?: ParseTextOptions }
  | { type: "parse-binary"; id: string; file: File; formatId: string; options?: ParseBinaryOptions }
  | { type: "parse-media-meta"; id: string; file: File; formatId: string }
  | { type: "extract-archive"; id: string; file: File; formatId: string }
  | { type: "cancel"; id: string };

export interface ParsedTableResult {
  kind: "tabular";
  headers: string[];
  rows: (string | number)[][];
  sheetNames?: string[]; // xlsx
  tableNames?: string[]; // sqlite
  truncated?: boolean; // set when a row cap was hit (parquet/arrow/avro)
}

export interface IndexResult {
  kind: "index";
  offsets: number[];
  totalRows: number;
}

export interface ArchiveEntryResult {
  kind: "archive";
  entries: { path: string; data: Uint8Array }[];
}

export interface MediaMetaResult {
  kind: "media-meta";
  width?: number;
  height?: number;
  exif?: Record<string, unknown>;
  durationSec?: number;
  sampleRate?: number;
  channels?: number;
  bitrate?: number;
  codec?: string;
  title?: string;
  artist?: string;
  album?: string;
  georeferenced?: boolean; // set for a TIFF carrying GeoTIFF tags
  bbox?: [number, number, number, number];
  epsgCode?: number;
  // NIfTI (.nii/.nii.gz)
  depth?: number;
  timepoints?: number;
  voxelDtype?: string;
  pixelDims?: number[];
  // DICOM (.dcm)
  rows?: number;
  columns?: number;
  modality?: string;
  bitsAllocated?: number;
}

export type ParsedResult = ParsedTableResult | IndexResult | ArchiveEntryResult | MediaMetaResult;

export type ParseResponse =
  | { type: "ready" }
  | { type: "progress"; id: string; stage: ParseStage; done: number; total?: number; unit: ProgressUnit }
  | { type: "result"; id: string; data: ParsedResult }
  | { type: "error"; id: string; message: string; recoverable?: boolean };
