// Opt-in deployment test. Credentials are read only from the environment and never printed.
const help = `Usage: node scripts/smoke-studio-ai.mjs [--industry] [--expect-disabled]

Required environment:
  STUDIO_AI_SMOKE_URL          Studio backend or company gateway HTTPS origin
  STUDIO_AI_SMOKE_TOKEN        Short-lived account/gateway access token
  STUDIO_AI_SMOKE_CONNECTION   JSON shared connection (provider, model, baseUrl, apiKey)
Optional:
  STUDIO_AI_SMOKE_ORIGIN       Hosted interface origin; verifies gateway CORS preflight

Uses synthetic data only. The ordinary test makes two billable model requests.
--industry requires an internal-only installation. --expect-disabled verifies denial without model work.
This checks service responses; browser local-network permissions and network capture remain separate checks.`;
const flags = process.argv.slice(2);
if (flags.includes("--help")) { console.log(help); process.exit(0); }
async function main() {
  if (flags.some(flag => !["--industry", "--expect-disabled"].includes(flag))) throw new Error("Unknown flag. Use --help.");
  const raw = process.env.STUDIO_AI_SMOKE_URL, token = process.env.STUDIO_AI_SMOKE_TOKEN;
  if (!raw || !token || !process.env.STUDIO_AI_SMOKE_CONNECTION) throw new Error("Missing smoke-test environment. Use --help.");
  const base = new URL(raw);
  if (base.username || base.password || base.search || base.hash || base.pathname !== "/" || (base.protocol !== "https:" && !(base.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)))) throw new Error("Use an HTTPS origin, or HTTP loopback for development.");
  let connection;
  try { connection = JSON.parse(process.env.STUDIO_AI_SMOKE_CONNECTION); } catch { throw new Error("Connection JSON is invalid."); }
  if (!connection?.provider || !connection?.model) throw new Error("A provider and model are required.");
  const origin = process.env.STUDIO_AI_SMOKE_ORIGIN;
  async function request(path, method = "GET", body, extraHeaders = {}) {
    try {
      return await fetch(new URL(path, base), { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}), ...extraHeaders }, body: body ? JSON.stringify(body) : undefined, redirect: "error", signal: AbortSignal.timeout(120000) });
    } catch { throw new Error("Smoke request failed or timed out. Check service access, TLS, and endpoint availability."); }
  }
  if (origin) {
    const preflight = await request("/api/studio/ai/agent/turn", "OPTIONS", undefined, { Origin: new URL(origin).origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type,x-studio-project", "Access-Control-Request-Private-Network": "true" });
    if (!preflight.ok || preflight.headers.get("access-control-allow-origin") !== new URL(origin).origin || preflight.headers.get("access-control-allow-private-network") !== "true") throw new Error("Gateway CORS/private-network preflight failed.");
  }
  const settings = await request("/api/studio/ai/settings");
  if (!settings.ok) throw new Error(`Effective policy read failed (HTTP ${settings.status}).`);
  const { policy } = await settings.json();
  if (!policy || flags.includes("--industry") && policy.mode !== "industry-self-hosted") throw new Error("Expected an internal-only company gateway policy.");
  const tested = await request("/api/studio/ai/test", "POST", connection);
  if (flags.includes("--expect-disabled")) {
    const response = await tested.json().catch(() => ({}));
    if (tested.status !== 403 || response.code !== "AI_DISABLED") throw new Error("Expected an AI_DISABLED denial without upstream model execution.");
    console.log("PASS: effective policy loaded and provider request denied."); return;
  }
  if (!tested.ok || !(await tested.json()).ok) throw new Error(`Structured provider connection test failed (HTTP ${tested.status}).`);
  const turn = await request("/api/studio/ai/agent/turn", "POST", { connection, projectId: "synthetic-smoke-project", context: JSON.stringify({ request: "Create a Q1 report. Ask which fiscal year and metrics I need before proposing work. No datasets are attached and no execution capabilities are supplied.", capabilities: [], observations: [] }) }, { "X-Studio-Project": "synthetic-smoke-project" });
  if (!turn.ok) throw new Error(`Agent turn failed (HTTP ${turn.status}).`);
  const result = await turn.json();
  if (result.data?.kind !== "clarify" || !result.data.questions?.length || result.data.plan) throw new Error("Agent did not return the required clarification without inventing a workflow.");
  console.log(`PASS: ${policy.mode} policy, structured connection and agent clarification. No project artifacts or execution grants created.`);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
