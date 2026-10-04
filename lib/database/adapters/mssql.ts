/* eslint-disable @typescript-eslint/no-explicit-any */
import type {
  AdapterContext,
  ColumnMeta,
  DatabaseAdapter,
  TableMeta,
  TableRef,
} from "../types";
import { rowsFromRecords } from "../rows";
import {
  buildSqlTableName,
  clampBatchLimit,
  clampPreviewLimit,
  ensureSingleStatement,
  normalizeOffset,
  quoteSqlIdentifier,
} from "../security";
import { getMssqlPool } from "../pool";
import { getCachedTableMeta } from "../schemaCache";
import { readByKey } from "../keysetRead";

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

// Borrows from the per-connection cached ConnectionPool rather than opening
// a fresh one and closing it after every single call — see getMssqlPool in
// lib/database/pool.ts. Every caller below ignores the first (`_sql`)
// argument; it's kept only so call sites don't need to change shape.
async function withMssqlPool<T>(ctx: AdapterContext, fn: (sql: any, pool: any) => Promise<T>): Promise<T> {
  const pool = await getMssqlPool(ctx);
  return fn(undefined, pool);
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
      let primaryKey: string[] | undefined;
      try {
        const key = await pool
          .request()
          .input("schema", table.schema || "dbo")
          .input("name", table.name)
          .query(
            `select c.name as column_name
             from sys.indexes i
             join sys.index_columns ic on ic.object_id = i.object_id and ic.index_id = i.index_id
             join sys.columns c on c.object_id = ic.object_id and c.column_id = ic.column_id
             join sys.tables t on t.object_id = i.object_id
             join sys.schemas s on s.schema_id = t.schema_id
             where i.is_primary_key = 1 and s.name = @schema and t.name = @name
             order by ic.key_ordinal`,
          );
        if (key.recordset.length > 0) primaryKey = key.recordset.map((row: Record<string, unknown>) => String(row.column_name));
      } catch {}
      return {
        ref: { ...table, displayName: table.displayName || displayTable(table) },
        columns: normalizeColumns(result.recordset),
        rowCountEstimate: null,
        primaryKey,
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
      const meta = await getCachedTableMeta(ctx, table, () => this.describeTable(ctx, table));
      const keyed = await readByKey({
        dialect: "mssql",
        table: buildSqlTableName(table),
        meta,
        options,
        limit,
        run: async (query) => {
          const request = pool.request();
          query.params.forEach((value, i) => request.input(`p${i + 1}`, value));
          return (await request.query(ensureSingleStatement(query.sql))).recordset as Record<string, unknown>[];
        },
      });
      if (keyed) return keyed;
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
  async aggregate(ctx, table, spec) {
    return withMssqlPool(ctx, async (_sql, pool) => {
      const groupCol = quoteSqlIdentifier(spec.groupBy);
      const selectParts = [
        `${groupCol} AS name`,
        ...spec.measures.map(
          (m) => `${m.agg.toUpperCase()}(${quoteSqlIdentifier(m.field)}) AS ${quoteSqlIdentifier(m.field)}`,
        ),
      ];
      const sqlText = ensureSingleStatement(
        `select ${selectParts.join(", ")} from ${buildSqlTableName(table)} group by ${groupCol}`,
      );
      const result = await pool.request().query(sqlText);
      return { rows: result.recordset as Record<string, string | number>[], totalGroups: result.recordset.length };
    });
  },
  async estimatedCount(ctx, table) {
    return withMssqlPool(ctx, async (_sql, pool) => {
      // sys.partitions gives a fast approximate row count (heap/clustered index), like
      // postgres's pg_class.reltuples — falls back to an exact COUNT(*) if unavailable.
      const result = await pool
        .request()
        .input("schema", table.schema || "dbo")
        .input("name", table.name)
        .query(
          `select sum(p.rows) as estimate
           from sys.partitions p
           join sys.tables t on p.object_id = t.object_id
           join sys.schemas s on t.schema_id = s.schema_id
           where s.name = @schema and t.name = @name and p.index_id in (0, 1)`,
        );
      const estimate = result.recordset[0]?.estimate;
      if (estimate != null) return Number(estimate);
      const exact = await pool.request().query(`select count(*) as count from ${buildSqlTableName(table)}`);
      return Number(exact.recordset[0]?.count ?? 0);
    });
  },
};
