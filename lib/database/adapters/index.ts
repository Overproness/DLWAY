/* eslint-disable @typescript-eslint/no-explicit-any */
import type {
  AdapterContext,
  AdapterPreviewOptions,
  ColumnMeta,
  DatabaseAdapter,
  DatabaseEngine,
  DatabaseRowsResult,
  SchemaMeta,
  SchemaSnapshot,
  TableMeta,
  TableRef,
} from "../types";
import { rowsFromRecords } from "../rows";
import {
  buildBigQueryTableName,
  buildMysqlTableName,
  buildSqlTableName,
  clampBatchLimit,
  clampPreviewLimit,
  ensureSingleStatement,
  normalizeOffset,
  quoteSqlIdentifier,
} from "../security";
import { mssqlAdapter } from "./mssql";
import { httpAdapter } from "./http";
import { vectorAdapter } from "./vector";
import { sqlAggregate, sqlEstimatedCount, type SqlClient } from "./sql-shared";
import { mongoAggregate, mongoEstimatedCount } from "./mongodb";
import { getPostgresPool, getMysqlPool, getMongoClient, getSnowflakeConnection, getBigQueryClient } from "../pool";
import { getCachedTableMeta } from "../schemaCache";
import { readByKey } from "../keysetRead";
import { readMongoByKey } from "./mongoKeyset";

function displayTable(ref: TableRef): string {
  return [ref.database, ref.schema, ref.name].filter(Boolean).join(".");
}

function groupTables(engine: DatabaseEngine, connectionId: string, rows: TableMeta[]): SchemaSnapshot {
  const schemaMap = new Map<string, SchemaMeta>();
  rows.forEach((table) => {
    const schemaName = table.ref.schema || table.ref.database || "default";
    const key = `${table.ref.database || ""}:${schemaName}`;
    const existing = schemaMap.get(key) || {
      name: schemaName,
      database: table.ref.database,
      tables: [],
    };
    existing.tables.push(table);
    schemaMap.set(key, existing);
  });
  return {
    engine,
    connectionId,
    refreshedAt: Date.now(),
    schemas: [...schemaMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

function sqlColumnType(row: Record<string, unknown>): string {
  return String(row.data_type || row.DATA_TYPE || row.type || row.TYPE || "unknown");
}

function normalizeSqlColumns(rows: Record<string, unknown>[]): ColumnMeta[] {
  return rows.map((row, index) => ({
    name: String(row.column_name || row.COLUMN_NAME || row.name || row.NAME),
    type: sqlColumnType(row),
    nullable: String(row.is_nullable || row.IS_NULLABLE || "").toUpperCase() !== "NO",
    ordinal: Number(row.ordinal_position || row.ORDINAL_POSITION || index + 1),
  }));
}

function rowLimit(options: AdapterPreviewOptions | undefined, mode: "preview" | "batch") {
  return mode === "preview" ? clampPreviewLimit(options?.limit) : clampBatchLimit(options?.limit);
}

// Borrows from a per-connection pg.Pool rather than opening a fresh
// TCP+TLS connection per call — pool.query() acquires/releases a pooled
// connection per query, so this is a drop-in replacement for the single
// long-lived `client` callers below already expect. See lib/database/pool.ts.
async function withPostgresClient<T>(ctx: AdapterContext, fn: (client: any) => Promise<T>): Promise<T> {
  const pool = await getPostgresPool(ctx);
  return fn(pool);
}

function makePostgresAdapter(engine: "postgres" | "redshift"): DatabaseAdapter {
  return {
    engine,
    async test(ctx) {
      await withPostgresClient(ctx, async (client) => {
        await client.query("select 1 as ok");
      });
      return { ok: true, message: `${engine} connection succeeded` };
    },
    async listSchemas(ctx) {
      return withPostgresClient(ctx, async (client) => {
        const tables = await client.query(
          `select table_schema, table_name, table_type
           from information_schema.tables
           where table_schema not in ('pg_catalog', 'information_schema')
           order by table_schema, table_name`,
        );
        const tableMetas: TableMeta[] = tables.rows.map((row: Record<string, unknown>) => {
          const kind = String(row.table_type).toLowerCase().includes("view") ? "view" : "table";
          const ref: TableRef = {
            engine,
            kind,
            database: ctx.connection.config.database,
            schema: String(row.table_schema),
            name: String(row.table_name),
          };
          return { ref: { ...ref, displayName: displayTable(ref) } };
        });
        return groupTables(engine, ctx.connection.id, tableMetas);
      });
    },
    async describeTable(ctx, table) {
      return withPostgresClient(ctx, async (client) => {
        const cols = await client.query(
          `select column_name, data_type, is_nullable, ordinal_position
           from information_schema.columns
           where table_schema = $1 and table_name = $2
           order by ordinal_position`,
          [table.schema || "public", table.name],
        );
        let primaryKey: string[] | undefined;
        try {
          const key = await client.query(
            `select a.attname as column_name
             from pg_index i
             join pg_class c on c.oid = i.indrelid
             join pg_namespace n on n.oid = c.relnamespace
             join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey)
             where i.indisprimary and n.nspname = $1 and c.relname = $2
             order by array_position(i.indkey::int2[], a.attnum)`,
            [table.schema || "public", table.name],
          );
          if (key.rows.length > 0) primaryKey = key.rows.map((row: Record<string, unknown>) => String(row.column_name));
        } catch {}
        let rowCountEstimate: number | null = null;
        try {
          const estimate = await client.query(
            `select reltuples::bigint as estimate
             from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = $1 and c.relname = $2
             limit 1`,
            [table.schema || "public", table.name],
          );
          rowCountEstimate = Number(estimate.rows?.[0]?.estimate ?? null) || null;
        } catch {}
        return {
          ref: { ...table, displayName: table.displayName || displayTable(table) },
          columns: normalizeSqlColumns(cols.rows),
          rowCountEstimate,
          primaryKey,
        };
      });
    },
    async preview(ctx, table, options) {
      return this.queryBatch(ctx, table, { ...options, limit: clampPreviewLimit(options?.limit) });
    },
    async queryBatch(ctx, table, options) {
      return withPostgresClient(ctx, async (client) => {
        const limit = rowLimit(options, "batch");
        const offset = normalizeOffset(options?.offset);
        const meta = await getCachedTableMeta(ctx, table, () => this.describeTable(ctx, table));
        const tableName = buildSqlTableName(table);
        const keyed = await readByKey({
          dialect: "postgres",
          table: tableName,
          meta,
          options,
          limit,
          run: async (query) => (await client.query(ensureSingleStatement(query.sql), query.params)).rows,
        });
        if (keyed) return keyed;
        const sql = ensureSingleStatement(`select * from ${tableName} limit $1 offset $2`);
        const result = await client.query(sql, [limit, offset]);
        return rowsFromRecords(result.rows, meta.columns, meta.rowCountEstimate, offset, limit);
      });
    },
    async aggregate(ctx, table, spec) {
      return withPostgresClient(ctx, (client) => sqlAggregate(client, table, spec, engine));
    },
    async estimatedCount(ctx, table) {
      return withPostgresClient(ctx, (client) => sqlEstimatedCount(client, table, engine));
    },
  };
}

// Same pooling story as withPostgresClient — mysql2's pool.execute() has the
// same signature as a single connection's, so callers are unchanged.
async function withMysqlConnection<T>(ctx: AdapterContext, fn: (connection: any) => Promise<T>): Promise<T> {
  const pool = await getMysqlPool(ctx);
  return fn(pool);
}

// mysql2's connection.execute() returns a [rows, fields] tuple, not {rows} — adapt it to SqlClient.
function mysqlSqlClient(connection: any): SqlClient {
  return {
    async query(sql, params) {
      const [rows] = await connection.execute(sql, params);
      return { rows: rows as Record<string, unknown>[] };
    },
  };
}

const mysqlAdapter: DatabaseAdapter = {
  engine: "mysql",
  async test(ctx) {
    await withMysqlConnection(ctx, async (connection) => {
      await connection.execute("select 1 as ok");
    });
    return { ok: true, message: "mysql connection succeeded" };
  },
  async listSchemas(ctx) {
    return withMysqlConnection(ctx, async (connection) => {
      const [rows] = await connection.execute(
        `select table_schema, table_name, table_type
         from information_schema.tables
         where table_schema not in ('information_schema', 'mysql', 'performance_schema', 'sys')
         order by table_schema, table_name`,
      );
      const tableMetas: TableMeta[] = (rows as Record<string, unknown>[]).map((row) => {
        const ref: TableRef = {
          engine: "mysql",
          kind: String(row.TABLE_TYPE || row.table_type).toLowerCase().includes("view") ? "view" : "table",
          database: String(row.TABLE_SCHEMA || row.table_schema),
          schema: String(row.TABLE_SCHEMA || row.table_schema),
          name: String(row.TABLE_NAME || row.table_name),
        };
        return { ref: { ...ref, displayName: displayTable(ref) } };
      });
      return groupTables("mysql", ctx.connection.id, tableMetas);
    });
  },
  async describeTable(ctx, table) {
    return withMysqlConnection(ctx, async (connection) => {
      const [rows] = await connection.execute(
        `select column_name, data_type, is_nullable, ordinal_position
         from information_schema.columns
         where table_schema = ? and table_name = ?
         order by ordinal_position`,
        [table.schema || table.database || ctx.connection.config.database, table.name],
      );
      let primaryKey: string[] | undefined;
      try {
        const [keyRows] = await connection.execute(
          `select column_name
           from information_schema.key_column_usage
           where table_schema = ? and table_name = ? and constraint_name = 'PRIMARY'
           order by ordinal_position`,
          [table.schema || table.database || ctx.connection.config.database, table.name],
        );
        if ((keyRows as unknown[]).length > 0) primaryKey = (keyRows as Record<string, unknown>[]).map((row) => String(row.COLUMN_NAME ?? row.column_name));
      } catch {}
      return {
        ref: { ...table, displayName: table.displayName || displayTable(table) },
        columns: normalizeSqlColumns(rows as Record<string, unknown>[]),
        rowCountEstimate: null,
        primaryKey,
      };
    });
  },
  async preview(ctx, table, options) {
    return this.queryBatch(ctx, table, { ...options, limit: clampPreviewLimit(options?.limit) });
  },
  async queryBatch(ctx, table, options) {
    return withMysqlConnection(ctx, async (connection) => {
      const limit = rowLimit(options, "batch");
      const offset = normalizeOffset(options?.offset);
      const meta = await getCachedTableMeta(ctx, table, () => this.describeTable(ctx, table));
      const keyed = await readByKey({
        dialect: "mysql",
        table: buildMysqlTableName(table),
        meta,
        options,
        limit,
        run: async (query) => {
          const [rows] = await connection.execute(ensureSingleStatement(query.sql), query.params);
          return rows as Record<string, unknown>[];
        },
      });
      if (keyed) return keyed;
      const sql = ensureSingleStatement(`select * from ${buildMysqlTableName(table)} limit ? offset ?`);
      const [rows] = await connection.execute(sql, [limit, offset]);
      return rowsFromRecords(rows as Record<string, unknown>[], meta.columns, meta.rowCountEstimate, offset, limit);
    });
  },
  async aggregate(ctx, table, spec) {
    return withMysqlConnection(ctx, (connection) => sqlAggregate(mysqlSqlClient(connection), table, spec, "mysql"));
  },
  async estimatedCount(ctx, table) {
    return withMysqlConnection(ctx, (connection) => sqlEstimatedCount(mysqlSqlClient(connection), table, "mysql"));
  },
};

function mongoUri(ctx: AdapterContext): string {
  const cfg = ctx.connection.config;
  if (ctx.connection.secrets.connectionString) return ctx.connection.secrets.connectionString;
  const user = cfg.username ? encodeURIComponent(String(cfg.username)) : "";
  const pass = ctx.connection.secrets.password ? `:${encodeURIComponent(ctx.connection.secrets.password)}` : "";
  const auth = user ? `${user}${pass}@` : "";
  const host = cfg.host || "localhost";
  const port = cfg.port ? `:${cfg.port}` : "";
  return `mongodb://${auth}${host}${port}/${cfg.database || "admin"}`;
}

// MongoClient already pools internally — the fix here is simply to stop
// closing it after every call, so it actually gets to reuse its pool instead
// of tearing down and reconnecting from scratch each time.
async function withMongo<T>(ctx: AdapterContext, fn: (client: any) => Promise<T>): Promise<T> {
  const client = await getMongoClient(ctx, mongoUri(ctx));
  return fn(client);
}

function inferMongoColumns(records: Record<string, unknown>[]): ColumnMeta[] {
  const keys = Array.from(new Set(records.flatMap((record) => Object.keys(record))));
  return keys.map((key, index) => ({
    name: key,
    type: records.some((record) => record[key] && typeof record[key] === "object") ? "object" : "mixed",
    ordinal: index + 1,
  }));
}

const mongoAdapter: DatabaseAdapter = {
  engine: "mongodb",
  async test(ctx) {
    await withMongo(ctx, async (client) => {
      await client.db(ctx.connection.config.database || "admin").command({ ping: 1 });
    });
    return { ok: true, message: "mongodb connection succeeded" };
  },
  async listSchemas(ctx) {
    return withMongo(ctx, async (client) => {
      const configuredDb = String(ctx.connection.config.database || "admin");
      let databases = [configuredDb];
      try {
        const listed = await client.db("admin").admin().listDatabases();
        databases = listed.databases.map((db: { name: string }) => db.name);
      } catch {}
      // Independent per-database calls — listing them concurrently rather
      // than one at a time matters once there's more than a handful of
      // databases on the server.
      const perDatabase = await Promise.all(
        databases.map(async (database) => {
          const collections = await client.db(database).listCollections().toArray();
          return collections.map((collection: { name: string; type?: string }) => {
            const ref: TableRef = {
              engine: "mongodb",
              kind: "collection",
              database,
              schema: database,
              name: collection.name,
            };
            return { ref: { ...ref, displayName: displayTable(ref) } };
          });
        }),
      );
      const metas: TableMeta[] = perDatabase.flat();
      return groupTables("mongodb", ctx.connection.id, metas);
    });
  },
  async describeTable(ctx, table) {
    return withMongo(ctx, async (client) => {
      const db = client.db(table.database || ctx.connection.config.database);
      const sample = await db.collection(table.name).find({}).limit(50).toArray();
      const countEstimate = await db.collection(table.name).estimatedDocumentCount().catch(() => null);
      return {
        ref: { ...table, displayName: table.displayName || displayTable(table) },
        columns: inferMongoColumns(sample as Record<string, unknown>[]),
        rowCountEstimate: countEstimate,
      };
    });
  },
  async preview(ctx, table, options) {
    return this.queryBatch(ctx, table, { ...options, limit: clampPreviewLimit(options?.limit) });
  },
  async queryBatch(ctx, table, options) {
    return withMongo(ctx, async (client) => {
      const limit = rowLimit(options, "batch");
      const offset = normalizeOffset(options?.offset);
      const db = client.db(table.database || ctx.connection.config.database);
      const cleanRecord = (record: Record<string, unknown>) => ({ ...record, _id: String(record._id) });
      const meta = await getCachedTableMeta(ctx, table, () => this.describeTable(ctx, table));
      // In _id order, past a position, when the request asks for it (the old skip/limit has no order at all).
      const keyed = await readMongoByKey({ collection: db.collection(table.name), meta, options, limit, clean: cleanRecord });
      if (keyed) return keyed;
      const records = await db.collection(table.name).find({}).skip(offset).limit(limit).toArray();
      const cleaned = records.map(cleanRecord);
      return rowsFromRecords(cleaned, meta.columns, meta.rowCountEstimate, offset, limit);
    });
  },
  async aggregate(ctx, table, spec) {
    return withMongo(ctx, (client) =>
      mongoAggregate(client.db(table.database || ctx.connection.config.database), table, spec),
    );
  },
  async estimatedCount(ctx, table) {
    return withMongo(ctx, (client) =>
      mongoEstimatedCount(client.db(table.database || ctx.connection.config.database), table),
    );
  },
};

// Borrows the per-connection cached Snowflake session rather than opening a
// fresh one (a 1-3s handshake) and destroying it on every single call — see
// getSnowflakeConnection in lib/database/pool.ts.
async function withSnowflake<T>(ctx: AdapterContext, fn: (connection: any) => Promise<T>): Promise<T> {
  const connection = await getSnowflakeConnection(ctx);
  return fn(connection);
}

function snowflakeExec(connection: any, sqlText: string, binds: unknown[] = []): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    connection.execute({
      sqlText: ensureSingleStatement(sqlText),
      binds,
      complete: (err: Error | undefined, _stmt: unknown, rows: Record<string, unknown>[]) => {
        if (err) reject(err);
        else resolve(rows || []);
      },
    });
  });
}

function snowflakeSqlClient(connection: any): SqlClient {
  return {
    async query(sql, params) {
      return { rows: await snowflakeExec(connection, sql, params) };
    },
  };
}

const snowflakeAdapter: DatabaseAdapter = {
  engine: "snowflake",
  async test(ctx) {
    await withSnowflake(ctx, async (connection) => {
      await snowflakeExec(connection, "select 1 as ok");
    });
    return { ok: true, message: "snowflake connection succeeded" };
  },
  async listSchemas(ctx) {
    return withSnowflake(ctx, async (connection) => {
      const db = quoteSqlIdentifier(String(ctx.connection.config.database || ""));
      const rows = await snowflakeExec(
        connection,
        `select table_catalog, table_schema, table_name, table_type from ${db}.information_schema.tables order by table_schema, table_name`,
      );
      const metas: TableMeta[] = rows.map((row) => {
        const ref: TableRef = {
          engine: "snowflake",
          kind: String(row.TABLE_TYPE || row.table_type).toLowerCase().includes("view") ? "view" : "table",
          database: String(row.TABLE_CATALOG || row.table_catalog || ctx.connection.config.database),
          schema: String(row.TABLE_SCHEMA || row.table_schema),
          name: String(row.TABLE_NAME || row.table_name),
        };
        return { ref: { ...ref, displayName: displayTable(ref) } };
      });
      return groupTables("snowflake", ctx.connection.id, metas);
    });
  },
  async describeTable(ctx, table) {
    return withSnowflake(ctx, async (connection) => {
      const db = quoteSqlIdentifier(String(table.database || ctx.connection.config.database || ""));
      const rows = await snowflakeExec(
        connection,
        `select column_name, data_type, is_nullable, ordinal_position from ${db}.information_schema.columns where table_schema = ? and table_name = ? order by ordinal_position`,
        [table.schema, table.name],
      );
      return {
        ref: { ...table, displayName: table.displayName || displayTable(table) },
        columns: normalizeSqlColumns(rows),
        rowCountEstimate: null,
      };
    });
  },
  async preview(ctx, table, options) {
    return this.queryBatch(ctx, table, { ...options, limit: clampPreviewLimit(options?.limit) });
  },
  async queryBatch(ctx, table, options) {
    return withSnowflake(ctx, async (connection) => {
      const limit = rowLimit(options, "batch");
      const offset = normalizeOffset(options?.offset);
      const meta = await getCachedTableMeta(ctx, table, () => this.describeTable(ctx, table));
      const rows = await snowflakeExec(
        connection,
        `select * from ${buildSqlTableName(table)} limit ? offset ?`,
        [limit, offset],
      );
      return rowsFromRecords(rows, meta.columns, meta.rowCountEstimate, offset, limit);
    });
  },
  async aggregate(ctx, table, spec) {
    return withSnowflake(ctx, (connection) => sqlAggregate(snowflakeSqlClient(connection), table, spec, "snowflake"));
  },
  async estimatedCount(ctx, table) {
    return withSnowflake(ctx, (connection) => sqlEstimatedCount(snowflakeSqlClient(connection), table, "snowflake"));
  },
};

const bigQueryAdapter: DatabaseAdapter = {
  engine: "bigquery",
  async test(ctx) {
    const client = await getBigQueryClient(ctx);
    await client.getDatasets({ maxResults: 1 });
    return { ok: true, message: "bigquery connection succeeded" };
  },
  async listSchemas(ctx) {
    const client = await getBigQueryClient(ctx);
    const [datasets] = await client.getDatasets();
    // Independent per-dataset calls — fan them out concurrently instead of
    // walking datasets one at a time.
    const perDataset = await Promise.all(
      datasets.map(async (dataset: any) => {
        const datasetId = dataset.id;
        if (!datasetId) return [];
        const [tables] = await dataset.getTables();
        return tables.flatMap((table: any) => {
          if (!table.id) return [];
          const ref: TableRef = {
            engine: "bigquery",
            kind: table.metadata?.type === "VIEW" ? "view" : "table",
            database: String(ctx.connection.config.projectId),
            schema: datasetId,
            name: table.id,
          };
          return [{ ref: { ...ref, displayName: displayTable(ref) } }];
        });
      }),
    );
    const metas: TableMeta[] = perDataset.flat();
    return groupTables("bigquery", ctx.connection.id, metas);
  },
  async describeTable(ctx, table) {
    const client = await getBigQueryClient(ctx);
    const dataset = client.dataset(table.schema || String(ctx.connection.config.dataset));
    const tableClient = dataset.table(table.name);
    const [metadata] = await tableClient.getMetadata();
    const columns: ColumnMeta[] = (metadata.schema?.fields || []).map((field: any, index: number) => ({
      name: field.name,
      type: field.type || "unknown",
      nullable: field.mode !== "REQUIRED",
      ordinal: index + 1,
    }));
    return {
      ref: { ...table, displayName: table.displayName || displayTable(table) },
      columns,
      rowCountEstimate: metadata.numRows ? Number(metadata.numRows) : null,
    };
  },
  async preview(ctx, table, options) {
    return this.queryBatch(ctx, table, { ...options, limit: clampPreviewLimit(options?.limit) });
  },
  async queryBatch(ctx, table, options) {
    const client = await getBigQueryClient(ctx);
    const limit = rowLimit(options, "batch");
    const offset = normalizeOffset(options?.offset);
    const meta = await getCachedTableMeta(ctx, table, () => this.describeTable(ctx, table));
    const sql = ensureSingleStatement(
      `select * from ${buildBigQueryTableName(table, String(ctx.connection.config.projectId || ""))} limit @limit offset @offset`,
    );
    const [rows] = await client.query({
      query: sql,
      params: { limit, offset },
      location: ctx.connection.config.location,
    });
    return rowsFromRecords(rows as Record<string, unknown>[], meta.columns, meta.rowCountEstimate, offset, limit);
  },
  // BigQuery's client uses named @params, not the positional ?/$1 style
  // sql-shared.ts's SqlClient assumes, so these are implemented directly
  // against the BigQuery client rather than through the shared SQL helpers.
  async aggregate(ctx, table, spec) {
    const client = await getBigQueryClient(ctx);
    const groupCol = quoteSqlIdentifier(spec.groupBy, "`");
    const selectParts = [
      `${groupCol} AS name`,
      ...spec.measures.map(
        (m) => `${m.agg.toUpperCase()}(${quoteSqlIdentifier(m.field, "`")}) AS ${quoteSqlIdentifier(m.field, "`")}`,
      ),
    ];
    const sql = ensureSingleStatement(
      `select ${selectParts.join(", ")} from ${buildBigQueryTableName(table, String(ctx.connection.config.projectId || ""))} group by ${groupCol}`,
    );
    const [rows] = await client.query({ query: sql, location: ctx.connection.config.location });
    const typedRows = rows as Record<string, string | number>[];
    return { rows: typedRows, totalGroups: typedRows.length };
  },
  async estimatedCount(ctx, table) {
    const meta = await this.describeTable(ctx, table);
    return meta.rowCountEstimate ?? 0;
  },
};

// SQLite has no adapter here: a SQLite file is on the person's computer, which only DLWAY Desktop can open.
const adapters: Record<Exclude<DatabaseEngine, "sqlite">, DatabaseAdapter> = {
  postgres: makePostgresAdapter("postgres"),
  redshift: makePostgresAdapter("redshift"),
  mysql: mysqlAdapter,
  mongodb: mongoAdapter,
  snowflake: snowflakeAdapter,
  bigquery: bigQueryAdapter,
  mssql: mssqlAdapter,
  http: httpAdapter,
  vector: vectorAdapter,
};

export function getDatabaseAdapter(engine: DatabaseEngine): DatabaseAdapter {
  if (engine === "sqlite") throw new Error("SQLite files open in DLWAY Desktop only: the server cannot read a file on your computer.");
  const adapter = adapters[engine];
  if (!adapter) throw new Error(`Unsupported database engine: ${engine}`);
  return adapter;
}

export async function previewTable(
  ctx: AdapterContext,
  table: TableRef,
  options?: AdapterPreviewOptions,
): Promise<DatabaseRowsResult> {
  return getDatabaseAdapter(ctx.connection.engine).preview(ctx, table, options);
}


