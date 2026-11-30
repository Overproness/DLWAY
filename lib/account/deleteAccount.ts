// Deleting an account and everything DLWAY's server keeps under it (Settings > Profile > Delete account; the privacy policy says what
// this removes). Projects, datasets and models live in the person's browser or folder and were never on the server, so they are not
// touched; the person keeps them, or clears them in the browser.
//
// The rules about who may delete are pure (checkDeletion) so they are tested without a database; deleteAccountData runs the deletions
// against whatever stores it is given, the real models by default.

export interface DeletableUser {
  userId: string;
  email: string;
  passwordHash: string | null;
  provider: string;
  providerId: string | null;
  subscriptionStatus?: string | null;
}

export interface DeletionRequest {
  /** The account's email address, typed again. */
  confirm?: unknown;
  /** The password, for an account that has one. */
  password?: unknown;
}

export type DeletionCheck = { ok: true } | { ok: false; status: number; error: string };

const RUNNING_SUBSCRIPTION = new Set(["active", "past_due", "incomplete"]);

/** Whether this request may delete this account. The password itself is checked by the caller (it needs bcrypt). */
export function checkDeletion(user: DeletableUser, request: DeletionRequest, ownsOrganization: boolean): DeletionCheck {
  const typed = typeof request.confirm === "string" ? request.confirm.trim().toLowerCase() : "";
  if (!typed || typed !== user.email.trim().toLowerCase()) return { ok: false, status: 400, error: "Type your account's email address to confirm." };
  if (user.passwordHash && (typeof request.password !== "string" || request.password.length === 0)) return { ok: false, status: 400, error: "Enter your password to confirm." };
  if (user.subscriptionStatus && RUNNING_SUBSCRIPTION.has(user.subscriptionStatus)) {
    return { ok: false, status: 409, error: "This account has a subscription that is still running. Cancel it first, or write to support@dlway.org and we will do both." };
  }
  if (ownsOrganization) {
    return { ok: false, status: 409, error: "This account owns an organisation, which needs an owner. Write to support@dlway.org to hand it over or close it, then delete the account." };
  }
  return { ok: true };
}

/** A collection the deletion removes documents from. Mongoose models fit this. */
export interface DeletableStore {
  deleteMany(filter: Record<string, unknown>): PromiseLike<{ deletedCount?: number }>;
}

export interface AccountStores {
  users: DeletableStore;
  refreshTokens: DeletableStore;
  passwordResetTokens: DeletableStore;
  databaseConnections: DeletableStore;
  databaseWriteLogs: DeletableStore;
  externalCredentials: DeletableStore;
  aiPreferences: DeletableStore;
  aiMemberships: DeletableStore;
  aiApprovals: DeletableStore;
  aiDailyUsage: DeletableStore;
  aiReservations: DeletableStore;
  /** The analytics records kept under a keyed hash of the account id, when analytics has a secret to make that key with. */
  analytics?: { accountKey: string; accountDays: DeletableStore; signups: DeletableStore } | null;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Removes everything the server keeps under the account. Each store is asked even if an earlier one failed; failures are reported. */
export async function deleteAccountData(userId: string, stores: AccountStores): Promise<{ deleted: Record<string, number>; failed: string[] }> {
  const byUser = { userId };
  // AI usage is counted under "<userId>:<day>" (and a run's own key under the same prefix).
  const usageKeys = { key: { $regex: `^${escapeRegex(userId)}:` } };
  const steps: [string, DeletableStore, Record<string, unknown>][] = [
    // Sessions first, so nothing can sign in while the rest goes.
    ["sessions", stores.refreshTokens, byUser],
    ["passwordResets", stores.passwordResetTokens, byUser],
    ["databaseConnections", stores.databaseConnections, byUser],
    ["databaseWriteLogs", stores.databaseWriteLogs, byUser],
    ["savedCredentials", stores.externalCredentials, byUser],
    ["aiSettings", stores.aiPreferences, byUser],
    ["organizationMembership", stores.aiMemberships, byUser],
    ["aiApprovals", stores.aiApprovals, byUser],
    ["aiUsage", stores.aiDailyUsage, usageKeys],
    ["aiReservations", stores.aiReservations, usageKeys],
  ];
  if (stores.analytics) {
    steps.push(["analyticsActiveDays", stores.analytics.accountDays, { accountKey: stores.analytics.accountKey }]);
    steps.push(["analyticsSignup", stores.analytics.signups, { accountKey: stores.analytics.accountKey }]);
  }
  // The account record last: if anything above failed, the person can still sign in and try again.
  steps.push(["account", stores.users, byUser]);

  const deleted: Record<string, number> = {};
  const failed: string[] = [];
  for (const [name, store, filter] of steps) {
    if (name === "account" && failed.length > 0) break;
    try {
      deleted[name] = (await store.deleteMany(filter)).deletedCount ?? 0;
    } catch {
      failed.push(name);
    }
  }
  return { deleted, failed };
}

const unreachable: DeletableStore = { deleteMany: () => Promise.reject(new Error("The analytics database could not be reached.")) };

/** The real stores. Analytics lives in its own database: with no key to find the account's records there, there are none to delete; when
 *  there is a key but the database cannot be reached, its stores fail, so the account record is kept and the person can try again. */
export async function defaultAccountStores(userId: string): Promise<AccountStores> {
  const { User, RefreshToken, PasswordResetToken, DatabaseConnection, DatabaseWriteLog, ExternalServiceCredential } = await import("@/lib/models");
  const { AiPreference, AiMembership, AiExecutionGrant, AiDailyUsage, AiUsageReservation } = await import("@/lib/ai/server-models");
  const { analyticsSecret, analyticsKey } = await import("@/lib/analytics/keys");
  const secret = analyticsSecret();
  let analytics: AccountStores["analytics"] = null;
  if (secret) {
    const accountKey = analyticsKey(secret, "account", userId);
    try {
      const { analyticsModels } = await import("@/lib/analytics/models");
      const { AccountDay, Signup } = await analyticsModels();
      analytics = { accountKey, accountDays: AccountDay, signups: Signup };
    } catch {
      analytics = { accountKey, accountDays: unreachable, signups: unreachable };
    }
  }
  return {
    users: User,
    refreshTokens: RefreshToken,
    passwordResetTokens: PasswordResetToken,
    databaseConnections: DatabaseConnection,
    databaseWriteLogs: DatabaseWriteLog,
    externalCredentials: ExternalServiceCredential,
    aiPreferences: AiPreference,
    aiMemberships: AiMembership,
    aiApprovals: AiExecutionGrant,
    aiDailyUsage: AiDailyUsage,
    aiReservations: AiUsageReservation,
    analytics,
  };
}
