import type { ColumnType } from "./types";

export interface ColumnMeta {
  name: string;
  type: ColumnType;
  nullable: boolean;
  uniqueCount: number;
  sampleValues: (string | number | null)[];
  min?: number;
  max?: number;
  meanLength?: number;
}

export interface DatasetSchema {
  datasetId: string;
  datasetName: string;
  rowCount: number;
  columns: ColumnMeta[];
  inferredAt: number;
  sourceKind: "file" | "databaseQuery";
}

export interface SchemaDriftReport {
  hasDrift: boolean;
  addedColumns: string[];
  removedColumns: string[];
  typeChangedColumns: { name: string; was: ColumnType; now: ColumnType }[];
  nullabilityChangedColumns: string[];
}
