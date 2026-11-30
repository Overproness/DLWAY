import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const state = vi.hoisted(() => ({ mode: "normal", fail: false, installation: "normal" }));
vi.mock("@/app/api/auth/_lib", () => ({ verifyAccessToken: async () => ({ sub: "member" }) }));
vi.mock("@/lib/ai/server-policy", () => ({ installationPolicy: () => ({ mode: state.installation }), getServerAiPolicy: async () => { if (state.fail) throw new Error("Policy unavailable"); return { mode: state.mode }; } }));
vi.mock("@/lib/analytics/server", () => ({ analyticsConfig: () => ({ enabled: true, secret: "test-secret-for-the-mock", timeZone: "UTC", excluded: [], admins: [] }), analyticsEnabledFor: () => true }));
vi.mock("@/lib/analytics/ingest", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/analytics/ingest")>()), storeIngestPlan: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ clientIp: () => "test", rateLimit: () => true }));
import { GET, POST } from "@/app/api/analytics/route";
import { storeIngestPlan } from "@/lib/analytics/ingest";
beforeEach(() => { state.mode = "normal"; state.installation = "normal"; state.fail = false; vi.clearAllMocks(); });
afterEach(() => vi.unstubAllEnvs());
it("rejects industry and unverifiable analytics before reading any submitted payload", async () => {
  for (const mode of ["industry-gateway", "industry-self-hosted", "normal"]) {
    state.mode = mode; state.fail = mode === "normal";
    const get = new NextRequest("https://studio.test/api/analytics", { headers: { Authorization: "Bearer test" } });
    expect(await (await GET(get)).json()).toEqual({ enabled: false });
    const request = new NextRequest("https://studio.test/api/analytics", { method: "POST", headers: { Authorization: "Bearer test" }, body: "private-invalid-json" });
    const read = vi.spyOn(request, "json");
    expect((await POST(request)).status).toBe(204); expect(read).not.toHaveBeenCalled();
  }
  state.installation = "industry-self-hosted";
  expect(await (await GET(new NextRequest("https://studio.test/api/analytics"))).json()).toEqual({ enabled: false });
  expect(storeIngestPlan).not.toHaveBeenCalled();
});
