// The pseudonymous keys analytics stores instead of ids. A key is a keyed hash (HMAC-SHA-256, cut to 16 bytes) of an id with a label
// that says what the id is, so the same browser id and the same account id can never produce the same key, and without the secret
// the database alone cannot be matched to a browser or an account. The server can still recompute a key from an id it holds, so the
// honest word for these is pseudonymous, which is the word the privacy page uses.

import { createHmac } from "node:crypto";

export type KeyKind = "visitor" | "session" | "account";

export function analyticsKey(secret: string, kind: KeyKind, id: string): string {
  return createHmac("sha256", secret).update(`${kind}:${id}`).digest("hex").slice(0, 32);
}

/** The secret keys are made with: ANALYTICS_SECRET, or one derived for this purpose from JWT_SECRET so nothing extra has to be set up. */
export function analyticsSecret(env: Record<string, string | undefined> = process.env): string | null {
  const given = env.ANALYTICS_SECRET?.trim();
  if (given && given.length >= 16) return given;
  const base = env.JWT_SECRET?.trim();
  return base ? createHmac("sha256", base).update("dlway:analytics:v1").digest("hex") : null;
}
