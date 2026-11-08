import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ verify: vi.fn(), user: vi.fn(), sign: vi.fn(), apps: vi.fn() }));
vi.mock("firebase-admin/app", () => ({ getApps: mocks.apps, cert: vi.fn(), initializeApp: vi.fn() }));
vi.mock("firebase-admin/auth", () => ({ getAuth: () => ({ verifyIdToken: mocks.verify }) }));
vi.mock("@/lib/db-helpers", () => ({ findOrCreateOAuthUser: mocks.user }));
vi.mock("@/app/api/auth/_lib", () => ({ signTokens: mocks.sign, setRefreshCookie: (res: Response & { cookies: { set: (name: string, value: string) => void } }, token: string) => res.cookies.set("dlway_refresh", token) }));
vi.mock("@/lib/logger", () => ({ logger: { info() {}, warn() {}, error() {}, debug() {} } }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.apps.mockReturnValue([{}]);
  mocks.verify.mockResolvedValue({ uid: "google-user", email: "ada@example.com", email_verified: true, name: "Ada", firebase: { sign_in_provider: "google.com" } });
  mocks.user.mockResolvedValue({ id: "ada", email: "ada@example.com", name: "Ada" });
  mocks.sign.mockResolvedValue({ accessToken: "access", refreshToken: "refresh", expiresAt: 12345 });
});
const request = (body: unknown) => new NextRequest("http://localhost/api/auth/google", { method: "POST", body: JSON.stringify(body) });

it("returns a JSON session and cookie, so fetch does not follow an invisible Studio redirect", async () => {
  const { POST } = await import("@/app/api/auth/google/route");
  const response = await POST(request({ idToken: "verified-token" }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ accessToken: "access", expiresAt: 12345 });
  expect(response.headers.get("set-cookie")).toContain("dlway_refresh=refresh");
  expect(response.headers.get("location")).toBeNull();
});

it("reports verification failures as errors instead of successful redirects", async () => {
  mocks.verify.mockRejectedValue(new Error("Invalid provider token"));
  const { POST } = await import("@/app/api/auth/google/route");
  const response = await POST(request({ idToken: "invalid-token" }));
  expect(response.status).toBe(500);
  expect((await response.json()).error).toMatch(/Google sign-in failed/);
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(mocks.user).not.toHaveBeenCalled();
});

it.each([
  { email_verified: false, firebase: { sign_in_provider: "google.com" } },
  { email_verified: true, firebase: { sign_in_provider: "password" } },
])("refuses an unverified email or a token from another Firebase provider", async (claims) => {
  mocks.verify.mockResolvedValue({ email: "ada@example.com", ...claims });
  const { POST } = await import("@/app/api/auth/google/route");
  expect((await POST(request({ idToken: "token" }))).status).toBe(400);
  expect(mocks.sign).not.toHaveBeenCalled();
});

it("rejects a malformed token before calling the provider", async () => {
  const { POST } = await import("@/app/api/auth/google/route");
  expect((await POST(request({ idToken: {} }))).status).toBe(400);
  expect(mocks.verify).not.toHaveBeenCalled();
});
