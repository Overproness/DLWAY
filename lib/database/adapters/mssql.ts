/* eslint-disable @typescript-eslint/no-explicit-any */
import type {
  AdapterContext,
  ColumnMeta,
  DatabaseAdapter,
  DatabaseConnectionConfig,
  TableMeta,
  TableRef,
} from "../types";
import { rowsFromRecords } from "../rows";
import {
  assertConnectionHostAllowed,
  buildSqlTableName,
  clampBatchLimit,
  clampPreviewLimit,
  ensureSingleStatement,
  normalizeOffset,
  quoteSqlIdentifier,
} from "../security";

function displayTable(ref: TableRef): string {
  return [ref.database, ref.schema, ref.name].filter(Boolean).join(".");
}

function normalizeColumns(rows: Record<string, unknown>[]): ColumnMeta[] {
  return rows.map((row, index) => ({
    name: String(row.COLUMN_NAME ?? row.column_name),
    type: String(row.DATA_TYPE ?? row.data_type ?? "unknown"),
    nullable: String(row.IS_NULLABLE ?? row.is_nullable ?? "").toUpperCase() !== "NO",
    ordinal: Number(row.ORDINAL_POSITION ?? row.ordinal_position ?? index + 1),
  }));
}

async function withMssqlPool<T>(ctx: AdapterContext, fn: (sql: any, pool: any) => Promise<T>): Promise<T> {
  const { connection } = ctx;
  const config = connection.config as DatabaseConnectionConfig;
  assertConnectionHostAllowed({ ...config, connectionString: connection.secrets.connectionString });
  const sql = await import("mssql");
  const pool = connection.secrets.connectionString
    ? new (sql as any).ConnectionPool(connection.secrets.connectionString)
    : new (sql as any).ConnectionPool({
        server: config.host,
        port: config.port,
        database: config.database,
        user: config.username,
        password: connection.secrets.password,
        connectTimeout: 10_000,
        requestTimeout: 30_000,
        options: {
          encrypt: config.ssl ?? true,
          trustServerCertificate: !config.ssl,
        },
      });
  await pool.connect();
  try {
    return await fn(sql, pool);
  } finally {
    await pool.close().catch(() => undefined);
  }
}

export const mssqlAdapter: DatabaseAdapter = {
  engine: "mssql",
  async test(ctx) {
    await withMssqlPool(ctx, async (_sql, pool) => {
      await pool.request().query("select 1 as ok");
    });
    return { ok: true, message: "mssql connection succeeded" };
  },
  async listSchemas(ctx) {
    return withMssqlPool(ctx, async (_sql, pool) => {
      const result = await pool.request().query(
        `select table_schema, table_name, table_type
         from information_schema.tables
         where table_schema not in ('sys', 'INFORMATION_SCHEMA')
         order by table_schema, table_name`,
      );
      const tableMetas: TableMeta[] = result.recordset.map((row: Record<string, unknown>) => {
        const ref: TableRef = {
          engine: "mssql",
          kind: String(row.TABLE_TYPE || row.table_type).toLowerCase().includes("view") ? "view" : "table",
          database: ctx.connection.config.database,
          schema: String(row.TABLE_SCHEMA || row.table_schema),
          name: String(row.TABLE_NAME || row.table_name),
        };
        return { ref: { ...ref, displayName: displayTable(ref) } };
      });
      const schemaMap = new Map<string, TableMeta[]>();
      tableMetas.forEach((meta) => {
        const key = meta.ref.schema || "dbo";
        schemaMap.set(key, [...(schemaMap.get(key) || []), meta]);
      });
      return {
        engine: "mssql" as const,
        connectionId: ctx.connection.id,
        refreshedAt: Date.now(),
        schemas: [...schemaMap.entries()]
          .map(([name, tables]) => ({ name, database: ctx.connection.config.database, tables }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    });
  },
  async describeTable(ctx, table) {
    return withMssqlPool(ctx, async (_sql, pool) => {
      const result = await pool
        .request()
        .input("schema", table.schema || "dbo")
        .input("name", table.name)
        .query(
          `select column_name, data_type, is_nullable, ordinal_position
           from information_schema.columns
           where table_schema = @schema and table_name = @name
           order by ordinal_position`,
        );
      return {
        ref: { ...table, displayName: table.displayName || displayTable(table) },
        columns: normalizeColumns(result.recordset),
        rowCountEstimate: null,
      };
    });
  },
  async preview(ctx, table, options) {
    return this.queryBatch(ctx, table, { ...options, limit: clampPreviewLimit(options?.limit) });
  },
  async queryBatch(ctx, table, options) {
    return withMssqlPool(ctx, async (_sql, pool) => {
      const limit = options?.limit != null ? clampBatchLimit(options.limit) : clampBatchLimit();
      const offset = normalizeOffset(options?.offset);
      const meta = await this.describeTable(ctx, table);
      const orderBy = meta.columns?.[0]?.name;
      if (!orderBy) {
        return rowsFromRecords([], meta.columns, meta.rowCountEstimate, offset, limit);
      }
      const sql = ensureSingleStatement(
        `select * from ${buildSqlTableName(table)} order by ${quoteSqlIdentifier(orderBy)} offset @offset rows fetch next @limit rows only`,
      );
      const result = await pool.request().input("offset", offset).input("limit", limit).query(sql);
      return rowsFromRecords(result.recordset, meta.columns, meta.rowCountEstimate, offset, limit);
    });
  },
};
