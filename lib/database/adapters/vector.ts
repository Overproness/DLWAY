import type { AdapterContext, DatabaseAdapter, SchemaSnapshot, TableMeta, TableRef } from "../types";
import { rowsFromRecords } from "../rows";
import { assertConnectionHostAllowed, clampBatchLimit, clampPreviewLimit, normalizeOffset } from "../security";
import {
  chromaGetToRows,
  pineconeFetchToRows,
  qdrantPointsToRows,
  vectorRowsToTable,
  type NormalizedVectorRow,
} from "./vectorHelpers";

const FETCH_TIMEOUT_MS = 15_000;
const MAX_CURSOR_PAGES = 20; // bounds "walk forward to reach offset" loops below

function authHeaders(ctx: AdapterContext): Record<string, string> {
  const cfg = ctx.connection.config;
  const provider = cfg.vectorProvider;
  const token = ctx.connection.secrets.token;
  if (!token) return {};
  if (provider === "qdrant") return { "api-key": token };
  if (provider === "pinecone") return { "Api-Key": token };
  // Chroma: bearer by default, or a custom header name if configured.
  return cfg.headerName ? { [cfg.headerName]: token } : { Authorization: `Bearer ${token}` };
}

async function fetchJson(ctx: AdapterContext, url: string, init?: RequestInit): Promise<unknown> {
  await assertConnectionHostAllowed(ctx.connection.config);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      redirect: "error",
      ...init,
      headers: { Accept: "application/json", "Content-Type": "application/json", ...authHeaders(ctx), ...init?.headers },
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Vector DB request to ${url} failed: ${res.status} ${res.statusText} ${body}`.trim());
    }
    return await res.json();
  } finally {
    clearTimeout(timeout);
  }
}

function baseUrl(ctx: AdapterContext): string {
  const url = ctx.connection.config.baseUrl;
  if (!url) throw new Error("This connection has no base URL configured.");
  return url.replace(/\/+$/, "");
}

// ---- Qdrant -----------------------------------------------------------
async function qdrantListCollections(ctx: AdapterContext): Promise<string[]> {
  const json = (await fetchJson(ctx, `${baseUrl(ctx)}/collections`)) as {
    result?: { collections?: { name: string }[] };
  };
  return (json.result?.collections || []).map((c) => c.name);
}

async function qdrantScrollTo(
  ctx: AdapterContext,
  collection: string,
  offset: number,
  limit: number,
): Promise<NormalizedVectorRow[]> {
  const pageSize = Math.max(limit, 100);
  let cursor: string | number | null = null;
  let skipped = 0;
  for (let page = 0; page < MAX_CURSOR_PAGES; page++) {
    const json = (await fetchJson(ctx, `${baseUrl(ctx)}/collections/${encodeURIComponent(collection)}/points/scroll`, {
      method: "POST",
      body: JSON.stringify({ limit: pageSize, offset: cursor, with_payload: true, with_vector: true }),
    })) as { result?: { points?: unknown[]; next_page_offset?: string | number | null } };
    const points = (json.result?.points || []) as Parameters<typeof qdrantPointsToRows>[0];
    if (skipped + points.length <= offset) {
      skipped += points.length;
    } else {
      const rows = qdrantPointsToRows(points);
      const startIndex = Math.max(0, offset - skipped);
      return rows.slice(startIndex, startIndex + limit);
    }
    cursor = json.result?.next_page_offset ?? null;
    if (cursor == null) return [];
  }
  throw new Error(`Offset ${offset} is too deep to reach for this Qdrant collection (page limit reached).`);
}

// ---- Chroma (v2 REST API: /api/v2/tenants/{t}/databases/{d}/collections) ----
const CHROMA_TENANT = "default_tenant";
const CHROMA_DATABASE = "default_database";

function chromaCollectionsUrl(ctx: AdapterContext): string {
  return `${baseUrl(ctx)}/api/v2/tenants/${CHROMA_TENANT}/databases/${CHROMA_DATABASE}/collections`;
}

async function chromaListCollections(ctx: AdapterContext): Promise<{ id: string; name: string }[]> {
  const json = (await fetchJson(ctx, chromaCollectionsUrl(ctx))) as { id: string; name: string }[];
  return json;
}

async function chromaResolveCollectionId(ctx: AdapterContext, name: string): Promise<string> {
  const collections = await chromaListCollections(ctx);
  const match = collections.find((c) => c.name === name);
  if (!match) throw new Error(`Chroma collection "${name}" was not found.`);
  return match.id;
}

async function chromaGet(
  ctx: AdapterContext,
  collectionName: string,
  offset: number,
  limit: number,
): Promise<NormalizedVectorRow[]> {
  const id = await chromaResolveCollectionId(ctx, collectionName);
  const json = await fetchJson(ctx, `${chromaCollectionsUrl(ctx)}/${id}/get`, {
    method: "POST",
    body: JSON.stringify({ limit, offset, include: ["metadatas", "embeddings"] }),
  });
  return chromaGetToRows(json as Parameters<typeof chromaGetToRows>[0]);
}

// ---- Pinecone (data-plane REST: baseUrl is the per-index host) ------------
async function pineconeFetchTo(
  ctx: AdapterContext,
  offset: number,
  limit: number,
): Promise<NormalizedVectorRow[]> {
  const namespace = ctx.connection.config.namespace;
  let cursor: string | null = null;
  let skipped = 0;
  let idsWindow: string[] = [];
  for (let page = 0; page < MAX_CURSOR_PAGES; page++) {
    const listUrl = new URL(`${baseUrl(ctx)}/vectors/list`);
    listUrl.searchParams.set("limit", String(Math.max(limit, 100)));
    if (namespace) listUrl.searchParams.set("namespace", namespace);
    if (cursor) listUrl.searchParams.set("paginationToken", cursor);
    const json = (await fetchJson(ctx, listUrl.toString())) as {
      vectors?: { id: string }[];
      pagination?: { next?: string };
    };
    const ids = (json.vectors || []).map((v) => v.id);
    if (skipped + ids.length <= offset) {
      skipped += ids.length;
    } else {
      idsWindow = ids.slice(Math.max(0, offset - skipped), Math.max(0, offset - skipped) + limit);
      break;
    }
    cursor = json.pagination?.next || null;
    if (!cursor) return [];
  }
  if (idsWindow.length === 0) return [];
  const fetchUrl = new URL(`${baseUrl(ctx)}/vectors/fetch`);
  for (const id of idsWindow) fetchUrl.searchParams.append("ids", id);
  if (namespace) fetchUrl.searchParams.set("namespace", namespace);
  const json = (await fetchJson(ctx, fetchUrl.toString())) as {
    vectors?: Record<string, Parameters<typeof pineconeFetchToRows>[0][string]>;
  };
  return pineconeFetchToRows(json.vectors || {});
}

async function fetchRows(ctx: AdapterContext, collection: string, offset: number, limit: number) {
  const provider = ctx.connection.config.vectorProvider;
  if (provider === "qdrant") return qdrantScrollTo(ctx, collection, offset, limit);
  if (provider === "chroma") return chromaGet(ctx, collection, offset, limit);
  if (provider === "pinecone") return pineconeFetchTo(ctx, offset, limit);
  throw new Error(`Unknown vector provider: "${provider}"`);
}

function collectionRef(ctx: AdapterContext, name: string): TableRef {
  return { engine: "vector", kind: "collection", name, displayName: name };
}

/**
 * Vector DB connector for Pinecone/Qdrant/Chroma via their REST APIs (no SDKs).
 * Rows are `id, <metadata columns>, embedding` (embedding as a JSON-string
 * column). Pinecone's control-plane index listing isn't implemented — its
 * `baseUrl` must be the index's own data-plane host, and `collection` is
 * just a display label for the one implicit index/namespace.
 */
export const vectorAdapter: DatabaseAdapter = {
  engine: "vector",
  async test(ctx) {
    const provider = ctx.connection.config.vectorProvider;
    if (provider === "qdrant") await qdrantListCollections(ctx);
    else if (provider === "chroma") await chromaListCollections(ctx);
    else if (provider === "pinecone") await fetchJson(ctx, `${baseUrl(ctx)}/describe_index_stats`, { method: "POST", body: "{}" });
    else throw new Error("Select a vector provider before testing the connection.");
    return { ok: true, message: `${provider} connection succeeded` };
  },
  async listSchemas(ctx): Promise<SchemaSnapshot> {
    const provider = ctx.connection.config.vectorProvider;
    let tables: TableMeta[];
    if (provider === "qdrant") {
      tables = (await qdrantListCollections(ctx)).map((name) => ({ ref: collectionRef(ctx, name) }));
    } else if (provider === "chroma") {
      tables = (await chromaListCollections(ctx)).map((c) => ({ ref: collectionRef(ctx, c.name) }));
    } else {
      const name = ctx.connection.config.collection || ctx.connection.config.namespace || "default";
      tables = [{ ref: collectionRef(ctx, name) }];
    }
    return { engine: "vector", connectionId: ctx.connection.id, refreshedAt: Date.now(), schemas: [{ name: "default", tables }] };
  },
  async describeTable(ctx, table) {
    const rows = await fetchRows(ctx, table.name, 0, clampPreviewLimit());
    const { columns } = vectorRowsToTable(rows);
    return { ref: table, columns, rowCountEstimate: null };
  },
  async preview(ctx, table, options) {
    return this.queryBatch(ctx, table, { ...options, limit: clampPreviewLimit(options?.limit) });
  },
  async queryBatch(ctx, table, options) {
    const limit = options?.limit != null ? clampBatchLimit(options.limit) : clampBatchLimit();
    const offset = normalizeOffset(options?.offset);
    const rows = await fetchRows(ctx, table.name, offset, limit);
    const { columns, rows: tableRows } = vectorRowsToTable(rows);
    return rowsFromRecords(tableRows, columns, null, offset, limit);
  },
  // No vector DB exposes a SQL-style group-by/aggregate over payload fields
  // through its REST API, so there's no real "aggregate" to implement here.
  async aggregate() {
    throw new Error("Aggregation isn't supported for vector DB connections.");
  },
  async estimatedCount(ctx, table) {
    const provider = ctx.connection.config.vectorProvider;
    if (provider === "qdrant") {
      const json = (await fetchJson(ctx, `${baseUrl(ctx)}/collections/${encodeURIComponent(table.name)}`)) as {
        result?: { points_count?: number };
      };
      return json.result?.points_count ?? 0;
    }
    if (provider === "chroma") {
      const id = await chromaResolveCollectionId(ctx, table.name);
      // Chroma's dedicated count endpoint — verify against your server version
      // if this returns an unexpected shape (Chroma's REST surface has moved
      // between v1/v2 across releases).
      const json = await fetchJson(ctx, `${chromaCollectionsUrl(ctx)}/${id}/count`, { method: "GET" });
      return typeof json === "number" ? json : ((json as { count?: number })?.count ?? 0);
    }
    if (provider === "pinecone") {
      const namespace = ctx.connection.config.namespace;
      const json = (await fetchJson(ctx, `${baseUrl(ctx)}/describe_index_stats`, {
        method: "POST",
        body: "{}",
      })) as { totalVectorCount?: number; namespaces?: Record<string, { vectorCount?: number }> };
      if (namespace) return json.namespaces?.[namespace]?.vectorCount ?? 0;
      return json.totalVectorCount ?? 0;
    }
    throw new Error(`Unknown vector provider: "${provider}"`);
  },
};
