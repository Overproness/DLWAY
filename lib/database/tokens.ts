import crypto from "crypto";
import type { TableRef } from "./types";

export interface DatabaseDatasetTokenPayload {
  sub: string;
  connectionId: string;
  tableRef: TableRef;
  serverDatasetId: string;
  iat: number;
  exp: number;
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64url(input: string): Buffer {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(padded, "base64");
}

function tokenSecret(): string {
  const secret = process.env.DATASET_TOKEN_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error("Missing env var: DATASET_TOKEN_SECRET or JWT_SECRET");
  return secret;
}

function sign(body: string): string {
  return base64url(crypto.createHmac("sha256", tokenSecret()).update(body).digest());
}

export function issueDatabaseDatasetToken(
  payload: Omit<DatabaseDatasetTokenPayload, "iat" | "exp">,
  ttlMs = 15 * 60 * 1000,
): string {
  const now = Date.now();
  const body = base64url(JSON.stringify({ ...payload, iat: now, exp: now + ttlMs }));
  return `${body}.${sign(body)}`;
}

export function verifyDatabaseDatasetToken(
  token: string,
): DatabaseDatasetTokenPayload | null {
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = sign(body);
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return null;
  try {
    const payload = JSON.parse(fromBase64url(body).toString("utf8")) as DatabaseDatasetTokenPayload;
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function createServerDatasetId(connectionId: string, tableDisplay: string): string {
  const digest = crypto
    .createHash("sha256")
    .update(`${connectionId}:${tableDisplay}:${Date.now()}:${Math.random()}`)
    .digest("hex")
    .slice(0, 16);
  return `dbds_${digest}`;
}
