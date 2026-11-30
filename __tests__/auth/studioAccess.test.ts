import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ cookie: vi.fn(), verify: vi.fn(), valid: vi.fn(), user: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: mocks.cookie }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock("@/app/api/auth/_lib", () => ({ verifyRefreshToken: mocks.verify, isRefreshTokenValid: mocks.valid, findUserById: mocks.user }));
vi.mock("@/components/studio/StudioShell", () => ({ Studio: () => null }));
vi.mock("@/components/auth/StudioAuthGate", () => ({ StudioAuthGate: () => null }));
beforeEach(() => { vi.clearAllMocks(); mocks.cookie.mockReturnValue({ value: "token" }); mocks.verify.mockResolvedValue({ sub: "ada" }); mocks.valid.mockResolvedValue(true); mocks.user.mockResolvedValue({ id: "ada" }); });

it.each(["missing", "forged", "revoked", "deleted-user"])("blocks Studio when the session is %s", async (scenario) => {
  if (scenario === "missing") mocks.cookie.mockReturnValue(undefined);
  if (scenario === "forged") mocks.verify.mockResolvedValue(null);
  if (scenario === "revoked") mocks.valid.mockResolvedValue(false);
  if (scenario === "deleted-user") mocks.user.mockResolvedValue(null);
  const { default: StudioPage } = await import("@/app/studio/[[...view]]/page");
  await expect(StudioPage()).rejects.toThrow("redirect:/login");
});

it("returns the authenticated Studio only after server verification", async () => {
  const { default: StudioPage } = await import("@/app/studio/[[...view]]/page");
  expect(await StudioPage()).toBeTruthy();
  expect(mocks.valid).toHaveBeenCalledWith("token");
  expect(mocks.user).toHaveBeenCalledWith("ada");
});

it("does not reinterpret a database outage as sign-out", async () => {
  mocks.valid.mockRejectedValue(new Error("Database unavailable"));
  const { default: StudioPage } = await import("@/app/studio/[[...view]]/page");
  await expect(StudioPage()).rejects.toThrow("Database unavailable");
});
