// Runs a native SQL request on a connection (lib/database/nativeSql.ts decides what may be sent; this sends it). The request goes through a small "session" the engine's driver provides: a read-only transaction where the engine
// has one (PostgreSQL, Redshift, MySQL), a statement time limit, the session statements, then the query with its parameters bound by the driver (never pasted into the text), the rows capped, and the transaction rolled back.
// A connection whose session was changed by session statements (MySQL) is closed rather than returned to the pool, so a setting never leaks into someone else's query. The executor is separate from the drivers so it can be tested
// with a stand-in that records what it was asked.
import { rowsFromRecords } from "../rows";
import { getBigQueryClient, getMssqlPool, getMysqlPool, getPostgresPool, getSnowflakeConnection } from "../pool";
import type { AdapterContext, ColumnMeta, DatabaseRowsResult } from "../types";
import {
  NativeSqlError,
  assertReadOnly,
  assertSessionStatement,
  bindNamedParameters,
  clampNativeLimit,
  clampTimeout,
  limitedSql,
  localizedSet,
  type BoundQuery,
  type NativeEngine,
  type NativeRequest,
  MAX_INIT_STATEMENTS,
} from "../nativeSql";

export interface NativeSession {
  /** Runs one statement. `bound` is the query with its parameters in the engine's style; `limit` is the most rows to read (a driver that can stop early does). */
  run(statement: string, bound?: BoundQuery, limit?: number): Promise<Record<string, unknown>[]>;
  /** Ends the session: `closeConnection` when its settings were changed and it must not be reused. */
  end(closeConnection: boolean): Promise<void>;
}

export interface NativeResult extends DatabaseRowsResult {
  /** More rows matched than were returned. */
  truncated: boolean;
  elapsedMs: number;
  limit: number;
  /** What was sent, for showing: the query with its parameters in the database's style. */
  sent: string;
}

const READ_ONLY_BEGIN: Partial<Record<NativeEngine, string>> = { postgres: "BEGIN READ ONLY", redshift: "BEGIN READ ONLY", mysql: "START TRANSACTION READ ONLY" };

/** Checks and runs a request on a session. */
export async function executeNative(session: NativeSession, engine: NativeEngine, request: NativeRequest, now: () => number = () => Date.now()): Promise<NativeResult> {
  // everything is checked before anything is sent
  const statement = assertReadOnly(request.sql, engine);
  const bound = bindNamedParameters(statement, request.params, engine);
  const init = (request.initSql ?? []).map((s) => s.trim()).filter(Boolean);
  if (init.length > MAX_INIT_STATEMENTS) throw new NativeSqlError(`At most ${MAX_INIT_STATEMENTS} session statements can be used.`);
  const checkedInit = init.map((s) => assertSessionStatement(s, engine));
  const limit = clampNativeLimit(request.limit);
  const timeout = clampTimeout(request.timeoutMs);
  const limited = limitedSql(bound.text, engine, limit);
  const started = now();
  let changedSession = false;
  const begin = READ_ONLY_BEGIN[engine];
  try {
    if (begin) await session.run(begin);
    if (engine === "postgres" || engine === "redshift") await session.run(`SET LOCAL statement_timeout = ${timeout}`);
    else if (engine === "mysql") {
      await session.run(`SET SESSION MAX_EXECUTION_TIME = ${timeout}`);
      changedSession = true;
    }
    for (const s of checkedInit) {
      await session.run(localizedSet(s, engine));
      if (engine === "mysql") changedSession = true;
    }
    const rows = await session.run(limited.sql, { ...bound, text: limited.sql }, limit + 1);
    if (begin) await session.run("ROLLBACK");
    const truncated = rows.length > limit;
    const kept = truncated ? rows.slice(0, limit) : rows;
    const columns: ColumnMeta[] | undefined = undefined;
    const result = rowsFromRecords(kept, columns, null, 0, limit);
    await session.end(changedSession);
    return { ...result, truncated, elapsedMs: now() - started, limit, sent: limited.sql };
  } catch (err) {
    if (begin) await session.run("ROLLBACK").catch(() => undefined);
    await session.end(true).catch(() => undefined);
    throw err;
  }
}

// ---- the drivers -----------------------------------------------------------------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any */
async function postgresSession(ctx: AdapterContext): Promise<NativeSession> {
  const pool = await getPostgresPool(ctx);
  const client = await pool.connect();
  return {
    async run(statement, bound) {
      const result = await client.query(statement, bound && bound.positional.length > 0 ? bound.positional : undefined);
      return (result.rows ?? []) as Record<string, unknown>[];
    },
    async end(closeConnection) {
      client.release(closeConnection ? true : undefined);
    },
  };
}

async function mysqlSession(ctx: AdapterContext): Promise<NativeSession> {
  const pool = await getMysqlPool(ctx);
  const connection = await pool.getConnection();
  return {
    async run(statement, bound) {
      // query(), not execute(): SHOW and EXPLAIN do not work as prepared statements, and the values are escaped by the driver either way
      const [rows] = await connection.query(statement, bound && bound.positional.length > 0 ? bound.positional : undefined);
      return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
    },
    async end(closeConnection) {
      if (closeConnection) connection.destroy();
      else connection.release();
    },
  };
}

async function mssqlSession(ctx: AdapterContext): Promise<NativeSession> {
  const pool = await getMssqlPool(ctx);
  return {
    // SQL Server has no read-only transaction to ask for; the text was checked, and rows are read as a stream that is cancelled at the limit so nothing is changed on the pooled connection
    run(statement, bound, limit) {
      return new Promise((resolve, reject) => {
        const request = pool.request();
        request.stream = true;
        for (const [name, value] of Object.entries(bound?.named ?? {})) request.input(name, value);
        const rows: Record<string, unknown>[] = [];
        let cancelled = false;
        request.on("row", (row: Record<string, unknown>) => {
          rows.push(row);
          if (limit !== undefined && rows.length >= limit && !cancelled) {
            cancelled = true;
            request.cancel();
          }
        });
        request.on("error", (err: Error) => (cancelled ? resolve(rows) : reject(err)));
        request.on("done", () => resolve(rows));
        request.query(statement);
      });
    },
    async end() {},
  };
}

async function snowflakeSession(ctx: AdapterContext): Promise<NativeSession> {
  const connection = await getSnowflakeConnection(ctx);
  return {
    run(statement, bound) {
      return new Promise((resolve, reject) => {
        connection.execute({ sqlText: statement, binds: bound?.positional ?? [], complete: (err: Error | undefined, _stmt: unknown, rows: Record<string, unknown>[]) => (err ? reject(err) : resolve(rows ?? [])) });
      });
    },
    async end() {},
  };
}

async function bigQuerySession(ctx: AdapterContext): Promise<NativeSession> {
  const client = await getBigQueryClient(ctx);
  const location = ctx.connection.config.location;
  return {
    async run(statement, bound, limit) {
      const options = { query: statement, params: bound && Object.keys(bound.named).length > 0 ? bound.named : undefined, location };
      // a dry run says what kind of statement it is, without running it
      const [dry] = await client.createQueryJob({ ...options, dryRun: true });
      const kind = dry.metadata?.statistics?.query?.statementType;
      if (kind && kind !== "SELECT") throw new NativeSqlError(`BigQuery says this is a ${kind} statement; only SELECT queries can be run here.`);
      const [job] = await client.createQueryJob(options);
      const [rows] = await job.getQueryResults({ maxResults: limit, autoPaginate: false });
      return rows as Record<string, unknown>[];
    },
    async end() {},
  };
}

export async function openNativeSession(ctx: AdapterContext, engine: NativeEngine): Promise<NativeSession> {
  switch (engine) {
    case "postgres":
    case "redshift":
      return postgresSession(ctx);
    case "mysql":
      return mysqlSession(ctx);
    case "mssql":
      return mssqlSession(ctx);
    case "snowflake":
      return snowflakeSession(ctx);
    case "bigquery":
      return bigQuerySession(ctx);
  }
}

/** Runs a request on a connection. */
export async function runNativeQuery(ctx: AdapterContext, engine: NativeEngine, request: NativeRequest): Promise<NativeResult> {
  // checked before a connection is taken from the pool
  assertReadOnly(request.sql, engine);
  for (const s of request.initSql ?? []) if (s.trim()) assertSessionStatement(s, engine);
  const session = await openNativeSession(ctx, engine);
  return executeNative(session, engine, request);
}
