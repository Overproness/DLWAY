import type { DatabaseEngine } from "@/lib/models";

export type { DatabaseEngine };

export type DatabaseObjectKind = "table" | "view" | "collection";

export interface EncryptedSecretPayload {
  alg: "aes-256-gcm";
  keyVersion: number;
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface DatabaseConnectionConfig {
  host?: string;
  port?: number;
  database?: string;
  schema?: string;
  username?: string;
  ssl?: boolean;
  connectionString?: string;
  account?: string;
  warehouse?: string;
  role?: string;
  projectId?: string;
  dataset?: string;
  location?: string;
  authMode?: "password" | "connectionString" | "serviceAccount" | "privateKey" | "none" | "bearer" | "header" | "basic";
  options?: Record<string, string | number | boolean>;
  // REST/GraphQL ("http") connector
  baseUrl?: string;
  recordsPath?: string;
  paginationStrategy?: "none" | "offset" | "page";
  pageParam?: string;
  limitParam?: string;
  // Shared HTTP-style auth (http + vector)
  headerName?: string;
  // Vector DB connector
  vectorProvider?: "pinecone" | "qdrant" | "chroma";
  collection?: string;
  namespace?: string;
}

export interface DatabaseConnectionSecret {
  password?: string;
  connectionString?: string;
  privateKey?: string;
  serviceAccountJson?: string;
  token?: string;
}

export interface DatabaseConnectionInput {
  name: string;
  engine: DatabaseEngine;
  adminMode?: boolean;
  config: DatabaseConnectionConfig;
  secrets: DatabaseConnectionSecret;
}

export interface DatabaseConnectionPublic {
  id: string;
  name: string;
  engine: DatabaseEngine;
  adminMode: boolean;
  config: DatabaseConnectionConfig;
  schemaCache?: SchemaSnapshot | null;
  lastTestedAt?: string | null;
  lastTestStatus?: "ok" | "failed" | null;
  lastTestMessage?: string | null;
  /** Round trip from the DLWAY server to the database during the last successful test — not
   *  from the user's browser. Null when the last test failed or predates this field. */
  lastTestLatencyMs?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface LoadedDatabaseConnection extends DatabaseConnectionPublic {
  userId: string;
  secrets: DatabaseConnectionSecret;
}

export interface TableRef {
  engine: DatabaseEngine;
  kind: DatabaseObjectKind;
  database?: string;
  schema?: string;
  name: string;
  displayName?: string;
}

export interface ColumnMeta {
  name: string;
  type: string;
  nullable?: boolean;
  ordinal?: number;
  sampleValues?: string[];
}

export interface TableMeta {
  ref: TableRef;
  columns?: ColumnMeta[];
  rowCountEstimate?: number | null;
}

export interface SchemaMeta {
  name: string;
  database?: string;
  tables: TableMeta[];
}

export interface SchemaSnapshot {
  engine: DatabaseEngine;
  connectionId: string;
  refreshedAt: number;
  schemas: SchemaMeta[];
}

export interface DatabaseRowsResult {
  headers: string[];
  rows: (string | number)[][];
  records: Record<string, string | number>[];
  columns: ColumnMeta[];
  rowCountEstimate?: number | null;
  nextOffset?: number | null;
}

export interface DatabaseDatasetBinding {
  sourceKind: "databaseQuery";
  connectionId: string;
  serverDatasetId: string;
  tableRef: TableRef;
  queryBacked: true;
  rowCountEstimate?: number | null;
  previewLimit: number;
  createdAt: number;
}

export interface AdapterPreviewOptions {
  limit?: number;
  offset?: number;
}

export interface AdapterContext {
  connection: LoadedDatabaseConnection;
}

export interface AggregateSpec {
  groupBy: string;
  measures: { field: string; agg: "sum" | "avg" | "count" | "min" | "max" }[];
}

export interface AggregateRowResult {
  rows: Record<string, string | number>[];
  totalGroups: number;
}

export interface DatabaseAdapter {
  engine: DatabaseEngine;
  test(ctx: AdapterContext): Promise<{ ok: true; message: string }>;
  listSchemas(ctx: AdapterContext): Promise<SchemaSnapshot>;
  describeTable(ctx: AdapterContext, table: TableRef): Promise<TableMeta>;
  preview(
    ctx: AdapterContext,
    table: TableRef,
    options?: AdapterPreviewOptions,
  ): Promise<DatabaseRowsResult>;
  queryBatch(
    ctx: AdapterContext,
    table: TableRef,
    options?: AdapterPreviewOptions,
  ): Promise<DatabaseRowsResult>;
  aggregate(
    ctx: { connection: LoadedDatabaseConnection },
    tableRef: TableRef,
    spec: AggregateSpec,
  ): Promise<AggregateRowResult>;

  estimatedCount(
    ctx: { connection: LoadedDatabaseConnection },
    tableRef: TableRef,
  ): Promise<number>;
}
