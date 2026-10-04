// lib/database/pool.ts
//
// Per-connectionId pooling for the database proxy. The adapters used to open
// a brand-new driver connection (full TCP+TLS handshake) for every single
// preview/aggregate/count call and tear it down immediately after — and
// Postgres's queryBatch made it worse by opening a *second* connection via
// describeTable inside the first. Caching a pool/client per connectionId for
// the life of the server process (mirroring the global-singleton pattern
// lib/db.ts already uses for the app's own Mongo connection, which survives
// Next.js dev-mode module reloads) turns that into "borrow an already-warm
// connection" on every call after the first.
//
// Pools must be evicted whenever a connection's config/secrets change or it's
// deleted — see evictPool, called from lib/database/service.ts.

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { AdapterContext, DatabaseConnectionConfig } from "./types";
import { assertConnectionHostAllowed } from "./security";
import { evictTableMetaCache } from "./schemaCache";
import { withZonelessDates } from "./pgTypes";

declare global {
  var _dlwayDbPools: {
    postgres: Map<string, any>;
    mysql: Map<string, any>;
    mongo: Map<string, any>;
    mssql: Map<string, any>;
    snowflake: Map<string, any>;
    bigquery: Map<string, any>;
  } | undefined;
}

const registry = globalThis._dlwayDbPools ?? (globalThis._dlwayDbPools = {
  postgres: new Map(),
  mysql: new Map(),
  mongo: new Map(),
  mssql: new Map(),
  snowflake: new Map(),
  bigquery: new Map(),
});

export async function getPostgresPool(ctx: AdapterContext): Promise<any> {
  const cacheKey = ctx.connection.id;
  const existing = registry.postgres.get(cacheKey);
  if (existing) return existing;

  const config = ctx.connection.config as DatabaseConnectionConfig;
  const mergedConfig = { ...config, connectionString: ctx.connection.secrets.connectionString };
  await assertConnectionHostAllowed(mergedConfig);

  const { Pool, types } = await import("pg");
  const pool = new Pool({
    // DATE / TIMESTAMP carry no time zone: hand them over as written instead of shifting them by this server's offset.
    types: withZonelessDates(types),
    connectionString: ctx.connection.secrets.connectionString,
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.username,
    password: ctx.connection.secrets.password,
    ssl: config.ssl ? { rejectUnauthorized: true } : undefined,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
    statement_timeout: 30_000,
    // Small cap: this proxy serves interactive preview/aggregate queries,
    // not app-level OLTP traffic — a handful of connections per user
    // connection is plenty and keeps us from exhausting the target DB's
    // max_connections if many users/tabs hit it at once.
    max: 5,
    idleTimeoutMillis: 5 * 60_000,
  });
  pool.on("error", () => {
    // Idle-connection errors (e.g. the DB restarting) shouldn't crash the
    // process — pg.Pool requires a listener or it throws unhandled.
    registry.postgres.delete(cacheKey);
  });
  registry.postgres.set(cacheKey, pool);
  return pool;
}

export async function getMysqlPool(ctx: AdapterContext): Promise<any> {
  const cacheKey = ctx.connection.id;
  const existing = registry.mysql.get(cacheKey);
  if (existing) return existing;

  const config = ctx.connection.config as DatabaseConnectionConfig;
  await assertConnectionHostAllowed({ ...config, connectionString: ctx.connection.secrets.connectionString });

  const mysql = await import("mysql2/promise");
  const pool = (mysql as any).createPool({
    uri: ctx.connection.secrets.connectionString,
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.username,
    password: ctx.connection.secrets.password,
    ssl: config.ssl ? {} : undefined,
    connectTimeout: 10_000,
    multipleStatements: false,
    connectionLimit: 5,
    idleTimeout: 5 * 60_000,
    // DATE / DATETIME / TIMESTAMP are handed over as MySQL writes them ("2026-01-02", "2026-01-02 10:30:00"). By default the driver builds a JavaScript
    // Date in THIS server's time zone, which then goes out as a UTC instant: on a server at UTC+5 the date 2026-01-02 reaches the browser as
    // 2026-01-01T19:00:00.000Z, a day early (checked against a real MySQL 8.4).
    dateStrings: true,
    // Integers past 2^53 (a BIGINT id) arrive as text instead of being rounded to the nearest number the browser can hold.
    supportBigNumbers: true,
  });
  registry.mysql.set(cacheKey, pool);
  return pool;
}

export async function getMongoClient(ctx: AdapterContext, uri: string): Promise<any> {
  const cacheKey = ctx.connection.id;
  const existing = registry.mongo.get(cacheKey);
  if (existing) return existing;

  await assertConnectionHostAllowed({ ...ctx.connection.config, connectionString: uri });

  const { MongoClient } = await import("mongodb");
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000, maxPoolSize: 5 });
  await client.connect();
  registry.mongo.set(cacheKey, client);
  return client;
}

// mssql's own ConnectionPool is itself a pool (like pg.Pool) — the adapter
// used to open one, run one query, and close it again on every single call.
// Cached the same way as the postgres pool above.
export async function getMssqlPool(ctx: AdapterContext): Promise<any> {
  const cacheKey = ctx.connection.id;
  const existing = registry.mssql.get(cacheKey);
  if (existing) return existing;

  const config = ctx.connection.config as DatabaseConnectionConfig;
  await assertConnectionHostAllowed({ ...config, connectionString: ctx.connection.secrets.connectionString });

  const sql = await import("mssql");
  const pool = ctx.connection.secrets.connectionString
    ? new (sql as any).ConnectionPool(ctx.connection.secrets.connectionString)
    : new (sql as any).ConnectionPool({
        server: config.host,
        port: config.port,
        database: config.database,
        user: config.username,
        password: ctx.connection.secrets.password,
        connectTimeout: 10_000,
        requestTimeout: 30_000,
        pool: { max: 5, idleTimeoutMillis: 5 * 60_000 },
        options: {
          encrypt: config.ssl ?? true,
          trustServerCertificate: !config.ssl,
        },
      });
  pool.on("error", () => {
    registry.mssql.delete(cacheKey);
  });
  await pool.connect();
  registry.mssql.set(cacheKey, pool);
  return pool;
}

// snowflake-sdk has no built-in pool — createConnection() opens one physical
// connection, and the previous code paid its ~1-3s connect handshake on
// every single preview/aggregate call, then immediately destroyed it. Caching
// the single connection (same lifetime model as the Mongo client above) turns
// every call after the first into a reused, already-authenticated session.
export async function getSnowflakeConnection(ctx: AdapterContext): Promise<any> {
  const cacheKey = ctx.connection.id;
  const existing = registry.snowflake.get(cacheKey);
  if (existing) return existing;

  const config = ctx.connection.config as DatabaseConnectionConfig;
  await assertConnectionHostAllowed({ ...config, connectionString: ctx.connection.secrets.connectionString });

  const sfModule = await import("snowflake-sdk");
  const snowflake = (sfModule as any).default || sfModule;
  const connection = snowflake.createConnection({
    account: config.account,
    username: config.username,
    password: ctx.connection.secrets.password,
    privateKey: ctx.connection.secrets.privateKey,
    warehouse: config.warehouse,
    database: config.database,
    schema: config.schema,
    role: config.role,
    application: "DLWAY",
  });
  await new Promise<void>((resolve, reject) => {
    connection.connect((err: Error | undefined) => (err ? reject(err) : resolve()));
  });
  registry.snowflake.set(cacheKey, connection);
  return connection;
}

// BigQuery's client construction re-parses the service-account JSON and
// re-initializes a GoogleAuth instance (which caches OAuth tokens on itself)
// on every call — caching the client lets token/keep-alive reuse actually happen.
export async function getBigQueryClient(ctx: AdapterContext): Promise<any> {
  const cacheKey = ctx.connection.id;
  const existing = registry.bigquery.get(cacheKey);
  if (existing) return existing;

  const config = ctx.connection.config as DatabaseConnectionConfig;
  const credentials = ctx.connection.secrets.serviceAccountJson
    ? JSON.parse(ctx.connection.secrets.serviceAccountJson)
    : undefined;
  const { BigQuery } = await import("@google-cloud/bigquery");
  const client = new BigQuery({ projectId: config.projectId, credentials, location: config.location });
  registry.bigquery.set(cacheKey, client);
  return client;
}

/** Closes and forgets any pooled resources for a connection — call whenever its config/secrets change or it's deleted. */
export async function evictPool(connectionId: string): Promise<void> {
  const pg = registry.postgres.get(connectionId);
  if (pg) {
    registry.postgres.delete(connectionId);
    await pg.end().catch(() => undefined);
  }
  const mysql = registry.mysql.get(connectionId);
  if (mysql) {
    registry.mysql.delete(connectionId);
    await mysql.end().catch(() => undefined);
  }
  const mongo = registry.mongo.get(connectionId);
  if (mongo) {
    registry.mongo.delete(connectionId);
    await mongo.close().catch(() => undefined);
  }
  const mssql = registry.mssql.get(connectionId);
  if (mssql) {
    registry.mssql.delete(connectionId);
    await mssql.close().catch(() => undefined);
  }
  const snowflake = registry.snowflake.get(connectionId);
  if (snowflake) {
    registry.snowflake.delete(connectionId);
    await new Promise<void>((resolve) => snowflake.destroy(() => resolve()));
  }
  registry.bigquery.delete(connectionId);
  evictTableMetaCache(connectionId);
}
