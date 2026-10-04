// The three engines a pipeline can write to, as `WriteBackend`s: how to look at a table, how to find its unique keys, and how to run statements in a transaction. Each uses the
// connection's own pool (lib/database/pool.ts) — so the credentials never leave the server — but takes a connection of its own for the length of a transaction.

/* eslint-disable @typescript-eslint/no-explicit-any */
import { getMssqlPool, getMysqlPool, getPostgresPool } from "../pool";
import type { LoadedDatabaseConnection } from "../types";
import type { TargetInfo, WriteBackend, WriteSession } from "./execute";
import type { Statement } from "./sql";

function infoFrom(typeText: unknown, columns: { name: string; nullable: boolean }[]): TargetInfo | null {
  if (typeText === undefined || typeText === null) return null;
  return { kind: String(typeText).toUpperCase() === "BASE TABLE" ? "table" : "view", columns };
}

/** Groups `(index, column, position)` rows into one list of column names per index, in key order; an index with an unnamed (expression) part is left out. */
function groupIndexes(rows: { idx: unknown; column: unknown; ord: unknown }[]): string[][] {
  const byIndex = new Map<string, { column: string | null; ord: number }[]>();
  for (const row of rows) {
    const key = String(row.idx);
    byIndex.set(key, [...(byIndex.get(key) ?? []), { column: row.column === null || row.column === undefined ? null : String(row.column), ord: Number(row.ord) }]);
  }
  return [...byIndex.values()].filter((parts) => parts.every((p) => p.column !== null)).map((parts) => parts.sort((a, b) => a.ord - b.ord).map((p) => p.column as string));
}

async function postgresBackend(connection: LoadedDatabaseConnection): Promise<WriteBackend> {
  const pool = await getPostgresPool({ connection });
  return {
    dialect: "postgres",
    defaultSchema: connection.config.schema?.trim() || "public",
    systemSchemas: ["pg_catalog", "information_schema", "pg_toast"],
    async describe(target) {
      const table = await pool.query("select table_type from information_schema.tables where table_schema = $1 and table_name = $2", [target.schema, target.name]);
      if (table.rows.length === 0) return null;
      const columns = await pool.query("select column_name, is_nullable from information_schema.columns where table_schema = $1 and table_name = $2 order by ordinal_position", [
        target.schema,
        target.name,
      ]);
      return infoFrom(
        table.rows[0].table_type,
        columns.rows.map((r: any) => ({ name: String(r.column_name), nullable: r.is_nullable === "YES" })),
      );
    },
    async uniqueKeys(target) {
      // Plain-column, non-partial unique indexes only: an expression or a WHERE clause makes ON CONFLICT (cols) not mean what the columns say.
      const result = await pool.query(
        `select i.indexrelid::text as idx, a.attname::text as col, k.ord as ord
         from pg_index i
         join pg_class c on c.oid = i.indrelid
         join pg_namespace n on n.oid = c.relnamespace
         cross join lateral unnest(i.indkey::int2[]) with ordinality as k(attnum, ord)
         join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum
         where i.indisunique and i.indisvalid and i.indpred is null and i.indexprs is null and n.nspname = $1 and c.relname = $2`,
        [target.schema, target.name],
      );
      return groupIndexes(result.rows.map((r: any) => ({ idx: r.idx, column: r.col, ord: r.ord })));
    },
    async transaction<T>(commit: boolean, fn: (session: WriteSession) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const session: WriteSession = {
          async exec(statement: Statement) {
            const result = await client.query(statement.sql, statement.params);
            return { rowCount: result.rowCount ?? 0, rows: result.rows ?? [] };
          },
        };
        const value = await fn(session);
        await client.query(commit ? "COMMIT" : "ROLLBACK");
        return value;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

async function mysqlBackend(connection: LoadedDatabaseConnection): Promise<WriteBackend> {
  const pool = await getMysqlPool({ connection });
  return {
    dialect: "mysql",
    defaultSchema: connection.config.database?.trim() || undefined,
    systemSchemas: ["mysql", "information_schema", "performance_schema", "sys"],
    async describe(target) {
      const [table] = await pool.query("select table_type as table_type from information_schema.tables where table_schema = ? and table_name = ?", [target.schema, target.name]);
      if (!Array.isArray(table) || table.length === 0) return null;
      const [columns] = await pool.query(
        "select column_name as column_name, is_nullable as is_nullable from information_schema.columns where table_schema = ? and table_name = ? order by ordinal_position",
        [target.schema, target.name],
      );
      return infoFrom(
        (table as any[])[0].table_type,
        (columns as any[]).map((r) => ({ name: String(r.column_name), nullable: r.is_nullable === "YES" })),
      );
    },
    async uniqueKeys(target) {
      const [rows] = await pool.query(
        "select index_name as idx, column_name as col, seq_in_index as ord from information_schema.statistics where table_schema = ? and table_name = ? and non_unique = 0",
        [target.schema, target.name],
      );
      return groupIndexes((rows as any[]).map((r) => ({ idx: r.idx, column: r.col, ord: r.ord })));
    },
    async transaction<T>(commit: boolean, fn: (session: WriteSession) => Promise<T>): Promise<T> {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const session: WriteSession = {
          async exec(statement: Statement) {
            const [result] = await conn.query(statement.sql, statement.params);
            if (Array.isArray(result)) return { rowCount: result.length, rows: result as Record<string, unknown>[] };
            return { rowCount: Number((result as any).affectedRows ?? 0), rows: [] };
          },
        };
        const value = await fn(session);
        if (commit) await conn.commit();
        else await conn.rollback();
        return value;
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      } finally {
        conn.release();
      }
    },
  };
}

async function mssqlBackend(connection: LoadedDatabaseConnection): Promise<WriteBackend> {
  const pool = await getMssqlPool({ connection });
  const sql = await import("mssql");
  const withParams = (request: any, params: Statement["params"]) => {
    params.forEach((value, i) => request.input(`p${i + 1}`, value));
    return request;
  };
  return {
    dialect: "mssql",
    defaultSchema: "dbo",
    systemSchemas: ["sys", "information_schema"],
    async describe(target) {
      const table = await pool
        .request()
        .input("schema", target.schema)
        .input("name", target.name)
        .query("select table_type from information_schema.tables where table_schema = @schema and table_name = @name");
      if (table.recordset.length === 0) return null;
      const columns = await pool
        .request()
        .input("schema", target.schema)
        .input("name", target.name)
        .query("select column_name, is_nullable from information_schema.columns where table_schema = @schema and table_name = @name order by ordinal_position");
      return infoFrom(
        table.recordset[0].table_type,
        columns.recordset.map((r: any) => ({ name: String(r.column_name), nullable: r.is_nullable === "YES" })),
      );
    },
    async uniqueKeys(target) {
      const result = await pool
        .request()
        .input("schema", target.schema)
        .input("name", target.name)
        .query(
          `select i.index_id as idx, c.name as col, ic.key_ordinal as ord
           from sys.indexes i
           join sys.index_columns ic on ic.object_id = i.object_id and ic.index_id = i.index_id
           join sys.columns c on c.object_id = ic.object_id and c.column_id = ic.column_id
           join sys.tables t on t.object_id = i.object_id
           join sys.schemas s on s.schema_id = t.schema_id
           where (i.is_unique = 1 or i.is_primary_key = 1) and ic.is_included_column = 0 and i.has_filter = 0 and s.name = @schema and t.name = @name`,
        );
      return groupIndexes(result.recordset.map((r: any) => ({ idx: r.idx, column: r.col, ord: r.ord })));
    },
    async transaction<T>(commit: boolean, fn: (session: WriteSession) => Promise<T>): Promise<T> {
      const tx = new (sql as any).Transaction(pool);
      await tx.begin();
      try {
        const session: WriteSession = {
          async exec(statement: Statement) {
            const result = await withParams(new (sql as any).Request(tx), statement.params).query(statement.sql);
            return { rowCount: (result.rowsAffected as number[]).reduce((a, b) => a + b, 0), rows: (result.recordset ?? []) as Record<string, unknown>[] };
          },
        };
        const value = await fn(session);
        if (commit) await tx.commit();
        else await tx.rollback();
        return value;
      } catch (err) {
        await tx.rollback().catch(() => {});
        throw err;
      }
    },
  };
}

/** The write backend for a connection, or null for an engine a pipeline can't write to. */
export async function createWriteBackend(connection: LoadedDatabaseConnection): Promise<WriteBackend | null> {
  if (connection.engine === "postgres") return postgresBackend(connection);
  if (connection.engine === "mysql") return mysqlBackend(connection);
  if (connection.engine === "mssql") return mssqlBackend(connection);
  return null;
}
