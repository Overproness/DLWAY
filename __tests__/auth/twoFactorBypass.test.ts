import { describe, it, expect, vi, beforeAll } from "vitest";

// signTokens() persists the refresh token via lib/db-helpers, which needs a
// live MongoDB connection — mock it out so this stays a pure JWT-logic test.
vi.mock("@/lib/db-helpers", () => ({
  saveRefreshToken: vi.fn(async () => {}),
  findUserByEmail: vi.fn(),
  findUserById: vi.fn(),
  createUser: vi.fn(),
  deleteRefreshToken: vi.fn(),
  isRefreshTokenValid: vi.fn(),
  getUserTwoFactorInfo: vi.fn(),
  getTwoFactorSecret: vi.fn(),
  setTwoFactorSecret: vi.fn(),
  enableTwoFactor: vi.fn(),
  disableTwoFactor: vi.fn(),
}));

beforeAll(() => {
  process.env.JWT_SECRET = "test-jwt-secret-at-least-32-characters-long";
  process.env.JWT_REFRESH_SECRET = "test-jwt-refresh-secret-at-least-32-characters";
});

describe("2FA challenge / access token isolation", () => {
  it("regression: a 2FA challenge token must NOT authenticate as an access token", async () => {
    const { signTwoFactorChallenge, verifyAccessToken } = await import("@/app/api/auth/_lib");

    // This is exactly the shape /api/auth/login returns while a user still
    // has an unverified second factor outstanding.
    const challengeToken = await signTwoFactorChallenge("user-123");

    const decoded = await verifyAccessToken(challengeToken);

    // Before the typ-claim fix, this returned the decoded payload (since the
    // challenge token is signed with the same JWT_SECRET and verifyAccessToken
    // only checked payload.sub) — i.e. a full account takeover / 2FA bypass
    // using nothing but a correct password.
    expect(decoded).toBeNull();
  });

  it("a challenge token still works for its actual purpose (2FA verification)", async () => {
    const { signTwoFactorChallenge, verifyTwoFactorChallenge } = await import("@/app/api/auth/_lib");

    const challengeToken = await signTwoFactorChallenge("user-123");
    const decoded = await verifyTwoFactorChallenge(challengeToken);

    expect(decoded?.sub).toBe("user-123");
  });

  it("a real access token verifies as an access token but not as a 2FA challenge", async () => {
    const { signTokens, verifyAccessToken, verifyTwoFactorChallenge } = await import("@/app/api/auth/_lib");

    const { accessToken } = await signTokens({ sub: "user-456", email: "u@example.com", name: "U" });

    const asAccess = await verifyAccessToken(accessToken);
    expect(asAccess?.sub).toBe("user-456");

    const asChallenge = await verifyTwoFactorChallenge(accessToken);
    expect(asChallenge).toBeNull();
  });

  it("a refresh token does not verify as an access token", async () => {
    const { signTokens, verifyAccessToken } = await import("@/app/api/auth/_lib");

    const { refreshToken } = await signTokens({ sub: "user-789", email: "u@example.com", name: "U" });

    // Different secret AND different typ claim — belt and suspenders.
    const decoded = await verifyAccessToken(refreshToken);
    expect(decoded).toBeNull();
  });
});
