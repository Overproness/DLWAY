import net from "net";
import type { DatabaseConnectionConfig, TableRef } from "./types";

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

function isPrivateIPv4(host: string): boolean {
  const parts = host.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return false;
  const [a, b] = parts;
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    a === 0
  );
}

function isPrivateIPv6(host: string): boolean {
  const normalized = host.toLowerCase();
  return (
    normalized === "::1" ||
    normalized === "::" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe80")
  );
}

export function isBlockedHost(host: string): boolean {
  const normalized = host.trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (!normalized) return false;
  if (["localhost", "localhost.localdomain"].includes(normalized)) return true;
  if (normalized.endsWith(".local") || normalized.endsWith(".localhost")) return true;
  const ipVersion = net.isIP(normalized);
  if (ipVersion === 4) return isPrivateIPv4(normalized);
  if (ipVersion === 6) return isPrivateIPv6(normalized);
  return false;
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

export function assertConnectionHostAllowed(config: DatabaseConnectionConfig) {
  const allowPrivate =
    config.allowPrivateHost === true ||
    process.env.DB_CONNECT_ALLOW_PRIVATE_HOSTS === "true" ||
    process.env.NODE_ENV !== "production";
  if (allowPrivate) return;
  const blocked = getHostCandidates(config).find(isBlockedHost);
  if (blocked) {
    throw new Error(
      `Private database host "${blocked}" is blocked. Set DB_CONNECT_ALLOW_PRIVATE_HOSTS=true only in trusted deployments.`,
    );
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

