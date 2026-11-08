import crypto from "node:crypto";
import connectDB from "@/lib/db";
import { RefreshToken } from "@/lib/models";
import { decryptString, encryptString, type EncryptedPayload } from "@/lib/crypto/secretBox";
import { signTokens, type IssuedTokens } from "@/app/api/auth/_lib";

// A lost response must be retryable across server instances, without issuing another session.
export const REFRESH_RETRY_MS = 120_000;
const hash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
function key() {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (!secret) throw new Error("Missing JWT_REFRESH_SECRET");
  return crypto.createHash("sha256").update(`dlway:refresh-retry:${secret}`).digest();
}

export async function replayRefresh(token: string): Promise<IssuedTokens | null> {
  await connectDB();
  const row = await RefreshToken.findOne({ token: hash(token), retryUntil: { $gt: new Date() } }).lean();
  if (!row?.replacement) return null;
  const tokens = JSON.parse(decryptString(row.replacement as EncryptedPayload, key())) as IssuedTokens;
  // Logout/password reset revokes the successor too; a retry must never resurrect it.
  const successor = await RefreshToken.findOne({ token: hash(tokens.refreshToken), expiresAt: { $gt: new Date() } }).lean();
  if (!successor) return null;
  // Several tabs may have already exchanged the successor. Follow its retry record rather
  // than handing a browser another spent cookie.
  return successor.rotatedTo ? replayRefresh(tokens.refreshToken) : tokens;
}

export async function rotateRefresh(token: string, claims: { sub: string; email: string; name: string }): Promise<IssuedTokens | null> {
  const replay = await replayRefresh(token);
  if (replay) return replay;
  const tokens = await signTokens(claims);
  const won = await RefreshToken.findOneAndUpdate(
    { token: hash(token), rotatedTo: { $exists: false }, expiresAt: { $gt: new Date() } },
    { $set: { rotatedTo: hash(tokens.refreshToken), retryUntil: new Date(Date.now() + REFRESH_RETRY_MS), replacement: encryptString(JSON.stringify(tokens), key()) } },
  );
  if (won) return tokens;
  // Another instance won, or logout revoked this session during token generation.
  await RefreshToken.deleteOne({ token: hash(tokens.refreshToken) });
  return replayRefresh(token);
}
