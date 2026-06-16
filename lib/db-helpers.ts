import { User, RefreshToken, PasswordResetToken } from "@/lib/models";
import type { StoredUser } from "@/app/api/auth/_lib";
import connectDB from "@/lib/db";
import crypto from "crypto";

export async function findUserById(id: string): Promise<StoredUser | null> {
  await connectDB();
  const u = await User.findOne({ userId: id }).lean<{ userId: string; name: string; email: string; passwordHash: string }>();
  if (!u) return null;
  return { id: u.userId, name: u.name, email: u.email, passwordHash: u.passwordHash };
}

export async function findUserByEmail(email: string): Promise<StoredUser | null> {
  await connectDB();
  const u = await User.findOne({ email: email.toLowerCase() }).lean<{ userId: string; name: string; email: string; passwordHash: string }>();
  if (!u) return null;
  return { id: u.userId, name: u.name, email: u.email, passwordHash: u.passwordHash };
}

export async function createUser(user: Omit<StoredUser, "id"> & { id?: string }): Promise<StoredUser> {
  await connectDB();
  const userId = user.id ?? crypto.randomUUID();
  const u = await User.create({ userId, name: user.name, email: user.email, passwordHash: user.passwordHash });
  return { id: u.userId as string, name: u.name as string, email: u.email as string, passwordHash: u.passwordHash as string };
}

// ─── OAuth ────────────────────────────────────────────────────────────────────

interface OAuthUserInput {
  email:      string;
  name:       string;
  provider:   string;
  providerId: string;
}

export async function findOrCreateOAuthUser(
  input: OAuthUserInput
): Promise<{ id: string; name: string; email: string }> {
  await connectDB();

  // Existing user with this email?
  const existing = await User.findOne({ email: input.email.toLowerCase() })
    .lean<{ userId: string; name: string; email: string }>();

  if (existing) {
    return { id: existing.userId, name: existing.name, email: existing.email };
  }

  // Create new OAuth user — no passwordHash
  const userId  = crypto.randomUUID();
  const created = await User.create({
    userId,
    name:         input.name,
    email:        input.email.toLowerCase(),
    passwordHash: null,
    provider:     input.provider,
    providerId:   input.providerId,
  });

  return {
    id:    created.userId as string,
    name:  created.name   as string,
    email: created.email  as string,
  };
}

const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

export async function saveRefreshToken(token: string, userId: string): Promise<void> {
  await connectDB();
  await RefreshToken.updateOne(
    { token },
    { token, userId, expiresAt: new Date(Date.now() + SEVEN_DAYS) },
    { upsert: true }
  );
}

export async function deleteRefreshToken(token: string): Promise<void> {
  await connectDB();
  await RefreshToken.deleteOne({ token });
}

export async function isRefreshTokenValid(token: string): Promise<boolean> {
  await connectDB();
  return !!(await RefreshToken.findOne({ token }));
}

// ─── Password Reset Tokens ──────────────────────────────────────────────────────

const ONE_HOUR = 60 * 60 * 1000;

export async function createPasswordResetToken(userId: string): Promise<string> {
  await connectDB();
  const rawToken = crypto.randomBytes(32).toString("hex");
  const hashedToken = crypto.createHash("sha256").update(rawToken).digest("hex");
  await PasswordResetToken.create({
    token: hashedToken,
    userId,
    expiresAt: new Date(Date.now() + ONE_HOUR),
  });
  return rawToken;
}

export async function consumePasswordResetToken(rawToken: string): Promise<string | null> {
  await connectDB();
  const hashedToken = crypto.createHash("sha256").update(rawToken).digest("hex");
  const doc = await PasswordResetToken.findOne({ token: hashedToken });
  if (!doc) return null;
  if (doc.expiresAt.getTime() < Date.now()) {
    await PasswordResetToken.deleteOne({ token: hashedToken });
    return null;
  }
  await PasswordResetToken.deleteOne({ token: hashedToken });
  return doc.userId as string;
}

// ─── Two-Factor Authentication ──────────────────────────────────────────────────

export async function setTwoFactorSecret(userId: string, secret: string): Promise<void> {
  await connectDB();
  await User.updateOne(
    { userId },
    { $set: { twoFactorSecret: secret } },
  );
}

export async function enableTwoFactor(
  userId: string,
  method: "authenticator" | "email",
): Promise<void> {
  await connectDB();
  await User.updateOne(
    { userId },
    { $set: { twoFactorEnabled: true, twoFactorMethod: method } },
  );
}

export async function disableTwoFactor(userId: string): Promise<void> {
  await connectDB();
  await User.updateOne(
    { userId },
    { $set: { twoFactorEnabled: false, twoFactorMethod: null, twoFactorSecret: null } },
  );
}

export async function getTwoFactorSecret(userId: string): Promise<string | null> {
  await connectDB();
  const user = await User.findOne({ userId }).lean<{ twoFactorSecret: string | null }>();
  return user?.twoFactorSecret ?? null;
}

export async function getUserTwoFactorInfo(
  userId: string,
): Promise<{ enabled: boolean; method: "authenticator" | "email" | null } | null> {
  await connectDB();
  const user = await User.findOne({ userId })
    .lean<{ twoFactorEnabled: boolean; twoFactorMethod: "authenticator" | "email" | null }>();
  if (!user) return null;
  return { enabled: user.twoFactorEnabled, method: user.twoFactorMethod };
}

// ─── OAuth Service Connection ───────────────────────────────────────────────────

export async function connectOAuthService(
  userId: string,
  provider: "github" | "google",
  data: { username?: string; email?: string },
): Promise<void> {
  await connectDB();
  const update: Record<string, unknown> = {};
  if (provider === "github") {
    update["connectedServices.github"] = {
      username: data.username,
      connectedAt: new Date(),
    };
  } else if (provider === "google") {
    update["connectedServices.google"] = {
      email: data.email,
      connectedAt: new Date(),
    };
  }
  await User.updateOne({ userId }, { $set: update });
}

export async function setUserPassword(userId: string, passwordHash: string): Promise<void> {
  await connectDB();
  await User.updateOne(
    { userId },
    { $set: { passwordHash, passwordSetAt: new Date() } },
  );
}

// ─── Full user fetch (for login 2FA check) ──────────────────────────────────────

export async function findUserByEmailFull(email: string) {
  await connectDB();
  return User.findOne({ email: email.toLowerCase() }).lean();
}

// ─── Stripe Subscription ───────────────────────────────────────────────────────

export async function updateUserPlan(
  userId: string,
  plan: "free" | "pro" | "max",
  stripeData?: {
    stripeCustomerId?: string;
    subscriptionId?: string;
    subscriptionStatus?: "active" | "canceled" | "past_due" | "incomplete" | null;
  },
): Promise<void> {
  await connectDB();
  const update: Record<string, unknown> = { plan };
  if (stripeData?.stripeCustomerId) update.stripeCustomerId = stripeData.stripeCustomerId;
  if (stripeData?.subscriptionId) update.subscriptionId = stripeData.subscriptionId;
  if (stripeData?.subscriptionStatus !== undefined) update.subscriptionStatus = stripeData.subscriptionStatus;
  await User.updateOne({ userId }, { $set: update });
}

export async function getUserByStripeCustomerId(customerId: string) {
  await connectDB();
  return User.findOne({ stripeCustomerId: customerId }).lean();
}
