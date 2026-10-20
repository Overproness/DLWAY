import type { AdapterContext, DatabaseAdapter, SchemaSnapshot, TableRef } from "../types";
import { rowsFromRecords } from "../rows";
import { assertConnectionHostAllowed, clampBatchLimit, clampPreviewLimit, normalizeOffset } from "../security";
import { buildPaginatedUrl, extractRecordsAtPath, recordsToRows } from "./httpHelpers";

const FETCH_TIMEOUT_MS = 15_000;

function authHeaders(ctx: AdapterContext): Record<string, string> {
  const cfg = ctx.connection.config;
  const mode = cfg.authMode || "none";
  if (mode === "bearer" && ctx.connection.secrets.token) {
    return { Authorization: `Bearer ${ctx.connection.secrets.token}` };
  }
  if (mode === "header" && ctx.connection.secrets.token) {
    return { [cfg.headerName || "X-API-Key"]: ctx.connection.secrets.token };
  }
  if (mode === "basic" && cfg.username && ctx.connection.secrets.password) {
    const encoded = Buffer.from(`${cfg.username}:${ctx.connection.secrets.password}`).toString("base64");
    return { Authorization: `Basic ${encoded}` };
  }
  return {};
}

async function fetchJson(ctx: AdapterContext, url: string): Promise<unknown> {
  await assertConnectionHostAllowed(ctx.connection.config);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      redirect: "error",
      headers: { Accept: "application/json", ...authHeaders(ctx) },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Request to ${url} failed: ${res.status} ${res.statusText}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timeout);
  }
}

function endpointTableRef(ctx: AdapterContext): TableRef {
  return {
    engine: "http",
    kind: "table",
    name: ctx.connection.name || "response",
    displayName: ctx.connection.name || "response",
  };
}

async function fetchRecords(
  ctx: AdapterContext,
  limit: number,
  offset: number,
): Promise<Record<string, unknown>[]> {
  const cfg = ctx.connection.config;
  if (!cfg.baseUrl) throw new Error("This connection has no base URL configured.");
  const url = buildPaginatedUrl(cfg.baseUrl, {
    strategy: cfg.paginationStrategy || "none",
    pageParam: cfg.pageParam,
    limitParam: cfg.limitParam,
    limit,
    offset,
  });
  const json = await fetchJson(ctx, url);
  return extractRecordsAtPath(json, cfg.recordsPath);
}

/**
 * Generic JSON REST connector: one connection = one endpoint = one dataset
 * (there's no universal notion of "list of tables" for an arbitrary API).
 * GraphQL endpoints aren't supported yet — point this at a REST JSON GET
 * endpoint that returns an array (optionally nested under `recordsPath`).
 */
export const httpAdapter: DatabaseAdapter = {
  engine: "http",
  async test(ctx) {
    await fetchRecords(ctx, 1, 0);
    return { ok: true, message: "HTTP endpoint responded with a valid JSON record array" };
  },
  async listSchemas(ctx): Promise<SchemaSnapshot> {
    const ref = endpointTableRef(ctx);
    return {
      engine: "http",
      connectionId: ctx.connection.id,
      refreshedAt: Date.now(),
      schemas: [{ name: "default", tables: [{ ref }] }],
    };
  },
  async describeTable(ctx, table) {
    const records = await fetchRecords(ctx, clampPreviewLimit(), 0);
    const { columns } = recordsToRows(records);
    return { ref: table, columns, rowCountEstimate: null };
  },
  async preview(ctx, table, options) {
    return this.queryBatch(ctx, table, { ...options, limit: clampPreviewLimit(options?.limit) });
  },
  async queryBatch(ctx, table, options) {
    const limit = options?.limit != null ? clampBatchLimit(options.limit) : clampBatchLimit();
    const offset = normalizeOffset(options?.offset);
    const records = await fetchRecords(ctx, limit, offset);
    const { columns, rows } = recordsToRows(records);
    return rowsFromRecords(rows, columns, null, offset, limit);
  },
  // A generic REST endpoint has no query language to push a group-by/count
  // down into, and no reliable way to know the total record count without
  // walking every page — rather than return a misleading partial number,
  // these are refused outright.
  async aggregate() {
    throw new Error("Aggregation isn't supported for REST API connections yet.");
  },
  async estimatedCount() {
    throw new Error("Row counts aren't supported for REST API connections yet.");
  },
};
