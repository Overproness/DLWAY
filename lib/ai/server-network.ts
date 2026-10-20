import { getServerAiPolicy } from "./server-policy";
import { AIError } from "./errors";
import { approvedOrigin } from "./policy";
import { getHostCandidates } from "@/lib/database/security";
import type { DatabaseConnectionConfig } from "@/lib/database/types";
export async function assertInternalDatabase(userId: string, engine: string, config: DatabaseConnectionConfig, connectionString?: string) {
  const policy = await getServerAiPolicy(userId); if (policy.mode === "normal") return;
  if (["bigquery", "snowflake"].includes(engine)) throw new AIError("DESTINATION_BLOCKED", "This cloud database connector is unavailable in internal-only mode. Use an approved internal database or gateway.", false, 403);
  const allowed = policy.networkOrigins.map(value => new URL(value).hostname);
  const hosts = getHostCandidates({ ...config, connectionString: connectionString ?? config.connectionString });
  if (!hosts.length || hosts.some(host => !allowed.includes(host))) throw new AIError("DESTINATION_BLOCKED", "This database host is not approved by your organization.", false, 403);
  if (config.baseUrl && !approvedOrigin(config.baseUrl, policy.networkOrigins)) throw new AIError("DESTINATION_BLOCKED", "The database API origin is not approved.", false, 403);
}
export async function assertInternalRuntime(userId: string, url: string) {
  const policy = await getServerAiPolicy(userId);
  if (policy.mode !== "normal" && !approvedOrigin(url, policy.networkOrigins)) throw new AIError("DESTINATION_BLOCKED", "The compute endpoint is not approved by your organization.", false, 403);
}
