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

declare global {
  var _dlwayDbPools: {
    postgres: Map<string, any>;
    mysql: Map<string, any>;
    mongo: Map<string, any>;
  } | undefined;
}

const registry = globalThis._dlwayDbPools ?? (globalThis._dlwayDbPools = {
  postgres: new Map(),
  mysql: new Map(),
  mongo: new Map(),
});

export async function getPostgresPool(ctx: AdapterContext): Promise<any> {
  const cacheKey = ctx.connection.id;
  const existing = registry.postgres.get(cacheKey);
  if (existing) return existing;

  const config = ctx.connection.config as DatabaseConnectionConfig;
  const mergedConfig = { ...config, connectionString: ctx.connection.secrets.connectionString };
  await assertConnectionHostAllowed(mergedConfig);

  const { Pool } = await import("pg");
  const pool = new Pool({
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
}
