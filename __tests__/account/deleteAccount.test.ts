import { describe, expect, it } from "vitest";
import { checkDeletion, deleteAccountData, type AccountStores, type DeletableStore, type DeletableUser } from "@/lib/account/deleteAccount";

const user: DeletableUser = { userId: "u1", email: "Person@Example.com", passwordHash: "$2b$hash", provider: "email", providerId: null, subscriptionStatus: null };

function recorder(fail = false) {
  const calls: Record<string, unknown>[] = [];
  const store: DeletableStore = {
    deleteMany: (filter) => {
      calls.push(filter);
      return fail ? Promise.reject(new Error("down")) : Promise.resolve({ deletedCount: 1 });
    },
  };
  return { store, calls };
}

function stores(overrides: Partial<Record<keyof AccountStores, DeletableStore>> = {}, analytics = true) {
  const names = ["users", "refreshTokens", "passwordResetTokens", "databaseConnections", "databaseWriteLogs", "externalCredentials", "aiPreferences", "aiMemberships", "aiApprovals", "aiDailyUsage", "aiReservations"] as const;
  const made = Object.fromEntries(names.map((n) => [n, recorder()])) as Record<(typeof names)[number], ReturnType<typeof recorder>>;
  const days = recorder();
  const signups = recorder();
  const result: AccountStores = {
    ...(Object.fromEntries(names.map((n) => [n, overrides[n] ?? made[n].store])) as Omit<AccountStores, "analytics">),
    analytics: analytics ? { accountKey: "k123", accountDays: days.store, signups: signups.store } : null,
  };
  return { result, made, days, signups };
}

describe("who may delete an account", () => {
  it("needs the email typed again, in any case", () => {
    expect(checkDeletion(user, { confirm: "someone@else.com", password: "x" }, false)).toMatchObject({ ok: false, status: 400 });
    expect(checkDeletion(user, { confirm: " person@example.COM ", password: "x" }, false)).toEqual({ ok: true });
  });

  it("needs the password when the account has one, and not when it signs in with Google or GitHub only", () => {
    expect(checkDeletion(user, { confirm: user.email }, false)).toMatchObject({ ok: false, error: expect.stringMatching(/password/) });
    expect(checkDeletion({ ...user, passwordHash: null, provider: "google" }, { confirm: user.email }, false)).toEqual({ ok: true });
  });

  it("refuses while a subscription is running, or while the account owns an organisation", () => {
    expect(checkDeletion({ ...user, subscriptionStatus: "active" }, { confirm: user.email, password: "x" }, false)).toMatchObject({ ok: false, status: 409 });
    expect(checkDeletion({ ...user, subscriptionStatus: "canceled" }, { confirm: user.email, password: "x" }, false)).toEqual({ ok: true });
    expect(checkDeletion(user, { confirm: user.email, password: "x" }, true)).toMatchObject({ ok: false, status: 409 });
  });
});

describe("deleting what the server keeps", () => {
  it("removes every kind of record under the account, the account record last", async () => {
    const { result, made, days, signups } = stores();
    const { deleted, failed } = await deleteAccountData("u1", result);
    expect(failed).toEqual([]);
    for (const name of ["refreshTokens", "passwordResetTokens", "databaseConnections", "databaseWriteLogs", "externalCredentials", "aiPreferences", "aiMemberships", "aiApprovals", "users"] as const) {
      expect(made[name].calls, name).toEqual([{ userId: "u1" }]);
    }
    expect(made.aiDailyUsage.calls).toEqual([{ key: { $regex: "^u1:" } }]);
    expect(made.aiReservations.calls).toEqual([{ key: { $regex: "^u1:" } }]);
    expect(days.calls).toEqual([{ accountKey: "k123" }]);
    expect(signups.calls).toEqual([{ accountKey: "k123" }]);
    expect(Object.keys(deleted).at(-1)).toBe("account");
  });

  it("keeps the account record when anything else failed, so the person can sign in and try again", async () => {
    const broken = recorder(true);
    const { result, made } = stores({ databaseConnections: broken.store });
    const { failed, deleted } = await deleteAccountData("u1", result);
    expect(failed).toEqual(["databaseConnections"]);
    expect(made.users.calls).toEqual([]);
    expect(deleted.account).toBeUndefined();
  });

  it("does not let a crafted id widen the usage match", async () => {
    const { result, made } = stores({}, false);
    await deleteAccountData("a.*", result);
    expect(made.aiDailyUsage.calls).toEqual([{ key: { $regex: "^a\\.\\*:" } }]);
  });
});
