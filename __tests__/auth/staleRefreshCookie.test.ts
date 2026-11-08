// proxy.ts only checks that the `dlway_refresh` cookie exists, and uses that to bounce /login and /signup to /studio. So when the cookie in the browser can no
// longer be exchanged (its row was rotated away or revoked, its JWT expired, its user was deleted) and nothing expires it, "Sign in" loops straight back to a
// signed-out studio until the user clears their site data by hand. The server must expire the cookie itself whenever it rejects it for good — and must NOT
// when the failure is transient (a DB error), or a blip would sign everybody out.

import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const db = vi.hoisted(() => ({
  saveRefreshToken: vi.fn(async () => {}),
  deleteRefreshToken: vi.fn(async () => {}),
  isRefreshTokenValid: vi.fn(async () => true),
  findUserById: vi.fn(async (id: string) => ({ id, name: "Ada", email: "ada@example.com" })),
}));

vi.mock("@/lib/db-helpers", () => ({
  ...db,
  findUserByEmail: vi.fn(),
  findUserByEmailForLogin: vi.fn(),
  createUser: vi.fn(),
  getUserTwoFactorInfo: vi.fn(),
  getTwoFactorSecret: vi.fn(),
  setTwoFactorSecret: vi.fn(),
  enableTwoFactor: vi.fn(),
  disableTwoFactor: vi.fn(),
}));
vi.mock("@/lib/refresh-rotation", () => ({ rotateRefresh: vi.fn(async (_token: string, claims: { sub: string; email: string; name: string }) => (await import("@/app/api/auth/_lib")).signTokens(claims)) }));
vi.mock("@/lib/logger", () => ({ logger: { info() {}, warn() {}, error() {}, debug() {} } }));

beforeAll(() => {
  process.env.JWT_SECRET = "test-jwt-secret-at-least-32-characters-long";
  process.env.JWT_REFRESH_SECRET = "test-jwt-refresh-secret-at-least-32-characters";
});

beforeEach(() => {
  db.isRefreshTokenValid.mockReset().mockResolvedValue(true);
  db.findUserById.mockReset().mockImplementation(async (id: string) => ({ id, name: "Ada", email: "ada@example.com" }));
  db.deleteRefreshToken.mockClear();
});

async function liveRefreshToken(): Promise<string> {
  const { signTokens } = await import("@/app/api/auth/_lib");
  return (await signTokens({ sub: "user-1", email: "ada@example.com", name: "Ada" })).refreshToken;
}

function request(path: string, method: "GET" | "POST", cookie?: string): NextRequest {
  return new NextRequest(`http://localhost${path}`, { method, headers: cookie ? { cookie: `dlway_refresh=${cookie}` } : {} });
}

/** The cookie the response asks the browser to store: "cleared" for an expiry, its value for a new one, undefined when it doesn't touch the cookie. */
function cookieSet(res: Response): "cleared" | string | undefined {
  const header = res.headers.get("set-cookie");
  if (!header) return undefined;
  const [pair] = header.split(";");
  const value = pair.slice(pair.indexOf("=") + 1);
  return /max-age=0/i.test(header) || value === "" ? "cleared" : value;
}

describe("POST /api/auth/refresh", () => {
  it("expires the cookie when the token is not a valid refresh JWT", async () => {
    const { POST } = await import("@/app/api/auth/refresh/route");
    const res = await POST(request("/api/auth/refresh", "POST", "not-a-jwt"));
    expect(res.status).toBe(401);
    expect(cookieSet(res)).toBe("cleared");
  });

  it("expires the cookie when the token was already rotated or revoked (no longer in the database)", async () => {
    // The user's case: a reload landed mid-rotation, the server swapped the token but the browser never got the new cookie.
    db.isRefreshTokenValid.mockResolvedValue(false);
    const { POST } = await import("@/app/api/auth/refresh/route");
    const res = await POST(request("/api/auth/refresh", "POST", await liveRefreshToken()));
    expect(res.status).toBe(401);
    expect(cookieSet(res)).toBe("cleared");
  });

  it("expires the cookie when the account no longer exists", async () => {
    db.findUserById.mockResolvedValue(null as never);
    const { POST } = await import("@/app/api/auth/refresh/route");
    const res = await POST(request("/api/auth/refresh", "POST", await liveRefreshToken()));
    expect(res.status).toBe(401);
    expect(cookieSet(res)).toBe("cleared");
  });

  it("leaves the cookie alone on a server error — the session may be perfectly good", async () => {
    db.isRefreshTokenValid.mockRejectedValue(new Error("mongo down"));
    const { POST } = await import("@/app/api/auth/refresh/route");
    const res = await POST(request("/api/auth/refresh", "POST", await liveRefreshToken()));
    expect(res.status).toBe(500);
    expect(cookieSet(res)).toBeUndefined();
  });

  it("has nothing to clear when there is no cookie", async () => {
    const { POST } = await import("@/app/api/auth/refresh/route");
    const res = await POST(request("/api/auth/refresh", "POST"));
    expect(res.status).toBe(401);
    expect(cookieSet(res)).toBeUndefined();
  });

  it("a good token still rotates: a fresh cookie replaces it, and it is not an expiry", async () => {
    const { POST } = await import("@/app/api/auth/refresh/route");
    // Issued a minute ago: a JWT is deterministic per payload and whole-second `iat`, so one minted in the same second as its replacement would be identical.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() - 60_000);
    const old = await liveRefreshToken();
    vi.useRealTimers();
    const res = await POST(request("/api/auth/refresh", "POST", old));
    expect(res.status).toBe(200);
    const next = cookieSet(res);
    expect(next).toBeTruthy();
    expect(next).not.toBe("cleared");
    expect(next).not.toBe(old);
    expect(db.deleteRefreshToken).not.toHaveBeenCalled();
  });
});

describe("GET /api/auth/status", () => {
  it("expires a cookie that is not a valid refresh JWT", async () => {
    const { GET } = await import("@/app/api/auth/status/route");
    const res = await GET(request("/api/auth/status", "GET", "not-a-jwt"));
    expect(await res.json()).toEqual({ authenticated: false });
    expect(cookieSet(res)).toBe("cleared");
  });

  it("expires a cookie whose token is no longer in the database", async () => {
    db.isRefreshTokenValid.mockResolvedValue(false);
    const { GET } = await import("@/app/api/auth/status/route");
    const res = await GET(request("/api/auth/status", "GET", await liveRefreshToken()));
    expect(await res.json()).toEqual({ authenticated: false });
    expect(cookieSet(res)).toBe("cleared");
  });

  it("leaves the cookie alone on a server error", async () => {
    db.isRefreshTokenValid.mockRejectedValue(new Error("mongo down"));
    const { GET } = await import("@/app/api/auth/status/route");
    const res = await GET(request("/api/auth/status", "GET", await liveRefreshToken()));
    expect(res.status).toBe(500);
    expect(cookieSet(res)).toBeUndefined();
  });

  it("does not touch the cookie when signed out, or when the session is good", async () => {
    const { GET } = await import("@/app/api/auth/status/route");

    const none = await GET(request("/api/auth/status", "GET"));
    expect(await none.json()).toEqual({ authenticated: false });
    expect(cookieSet(none)).toBeUndefined();

    const good = await GET(request("/api/auth/status", "GET", await liveRefreshToken()));
    expect(await good.json()).toEqual({ authenticated: true });
    expect(cookieSet(good)).toBeUndefined();
  });
});

describe("POST /api/auth/logout", () => {
  it("still expires the cookie, with the attributes the browser needs to match it", async () => {
    const { POST } = await import("@/app/api/auth/logout/route");
    const res = await POST(request("/api/auth/logout", "POST", await liveRefreshToken()));
    expect(cookieSet(res)).toBe("cleared");
    const header = res.headers.get("set-cookie")!.toLowerCase();
    expect(header).toContain("path=/");
    expect(header).toContain("httponly");
    expect(header).toContain("samesite=lax");
    expect(db.deleteRefreshToken).toHaveBeenCalledOnce();
  });
});
