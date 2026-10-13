import type { DatabaseConnectionConfig, TableRef } from "./types";
import { resolvesToPrivateAddress } from "@/lib/net/ssrf-guard";

const DEFAULT_PREVIEW_LIMIT = 200;
const MAX_PREVIEW_LIMIT = 1000;
const DEFAULT_BATCH_LIMIT = 1000;
const MAX_BATCH_LIMIT = 5000;

export function clampPreviewLimit(limit?: number): number {
  const requested = Number(limit || DEFAULT_PREVIEW_LIMIT);
  return Math.max(1, Math.min(MAX_PREVIEW_LIMIT, Math.floor(requested)));
}

export function clampBatchLimit(limit?: number): number {
  const requested = Number(limit || DEFAULT_BATCH_LIMIT);
  return Math.max(1, Math.min(MAX_BATCH_LIMIT, Math.floor(requested)));
}

export function normalizeOffset(offset?: number): number {
  const requested = Number(offset || 0);
  return Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : 0;
}

export function getHostCandidates(config: DatabaseConnectionConfig): string[] {
  const hosts = new Set<string>();
  if (config.host) hosts.add(config.host);
  for (const uri of [config.connectionString, config.baseUrl]) {
    if (!uri) continue;
    try {
      const parsed = new URL(uri);
      if (parsed.hostname) hosts.add(parsed.hostname);
    } catch {
      // Non-URL connection strings are rejected by the driver later.
    }
  }
  return [...hosts];
}

/**
 * Whether to allow connecting to a private/internal host at all — a server
 * operator's call (env var / non-production), never the client's. This used
 * to also honor a client-supplied `config.allowPrivateHost` flag, which let
 * any user disable the SSRF guard on their own connection by just setting it
 * to true in the request body; that flag has been removed from what the
 * client can set (see sanitizeConfig in lib/database/service.ts).
 */
function allowPrivateHosts(): boolean {
  return (
    process.env.DB_CONNECT_ALLOW_PRIVATE_HOSTS === "true" ||
    process.env.NODE_ENV !== "production"
  );
}

/**
 * Blocks connecting to a private/internal address. Resolves hostnames via
 * DNS rather than only pattern-matching the literal string, so a public
 * hostname that happens to resolve to an internal IP (DNS rebinding) is
 * caught too, not just literal `localhost`/`127.0.0.1`-style inputs.
 */
export async function assertConnectionHostAllowed(config: DatabaseConnectionConfig): Promise<void> {
  if (allowPrivateHosts()) return;
  for (const host of getHostCandidates(config)) {
    if (await resolvesToPrivateAddress(host)) {
      throw new Error(
        `Private database host "${host}" is blocked. Set DB_CONNECT_ALLOW_PRIVATE_HOSTS=true only in trusted deployments.`,
      );
    }
  }
}

export function quoteSqlIdentifier(value: string, quote = '"'): string {
  const escaped = value.replaceAll(quote, quote + quote);
  return `${quote}${escaped}${quote}`;
}

export function quoteMysqlIdentifier(value: string): string {
  return `\`${value.replaceAll("`", "``")}\``;
}

export function buildSqlTableName(table: TableRef, quote = '"'): string {
  const parts = [table.schema, table.name].filter(Boolean) as string[];
  return parts.map((part) => quoteSqlIdentifier(part, quote)).join(".");
}

export function buildMysqlTableName(table: TableRef): string {
  const parts = [table.schema || table.database, table.name].filter(Boolean) as string[];
  return parts.map(quoteMysqlIdentifier).join(".");
}

export function buildBigQueryTableName(table: TableRef, projectId?: string): string {
  const project = table.database || projectId;
  const dataset = table.schema;
  if (!project || !dataset) throw new Error("BigQuery table refs require project and dataset.");
  return `\`${project.replaceAll("`", "")}.${dataset.replaceAll("`", "")}.${table.name.replaceAll("`", "")}\``;
}

export function ensureSingleStatement(sql: string) {
  const trimmed = sql.trim().replace(/;+$/, "");
  if (trimmed.includes(";")) throw new Error("Only one statement is allowed.");
  return trimmed;
}

