import type { TableRef, DatabaseDatasetBinding } from "@/lib/database/types";
import type { DatasetSchema } from "@/lib/ml/preprocessing/columnSchema";

export type DataHubCell = string | number;

export interface ParsedDataset {
  headers: string[];
  rows: DataHubCell[][];
}

export interface SharedDataset extends ParsedDataset {
  name: string;
  records: Record<string, DataHubCell>[];
}

export interface LoadedFile {
  name: string;
  file: File;
  folder?: string;
  parsed?: ParsedDataset;
  text?: string;
  type: "csv" | "tsv" | "json" | "txt" | "binary" | "database";
  databaseBinding?: DatabaseDatasetBinding;
  databaseToken?: string;
}

export interface DataSource extends SharedDataset {
  id: string;
  folderPath?: string;
  format?: LoadedFile["type"];
  sourceKind?: "file" | "databaseQuery";
  connectionId?: string;
  serverDatasetId?: string;
  tableRef?: TableRef;
  queryBacked?: boolean;
  rowCountEstimate?: number | null;
  databaseToken?: string;
  size?: number;
  addedAt: number;
  parsed?: ParsedDataset;
  inferredSchema?: DatasetSchema;
}

export interface DataRegistry {
  sources: DataSource[];
  activeId: string | null;
}
