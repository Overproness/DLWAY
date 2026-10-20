// Browser MCP client — SSE transport only (stdio needs a subprocess, which
// doesn't exist here; see copilot-agent-plan.md Phase 10.2). Uses `fetch` +
// a manual SSE reader rather than `EventSource`, because EventSource can't
// send the Authorization/custom headers Phase 10.6 auth requires.
//
// Caveat that can't be resolved from the browser alone: the target MCP
// server must send CORS headers allowing this origin. Most MCP servers are
// built for CLI/server clients today and won't out of the box.

import type { MCPServerConfig as BaseMCPServerConfig, MCPToolRegistry } from "./types";
import { getAiPolicySnapshot, trackAiRequest } from "@/lib/ai/policy-state";
import { aiOffReason } from "@/lib/ai/switches";
import { getActiveProjectId } from "@/lib/project-store";

function mcpRestriction(): string | null {
  const policy = getAiPolicySnapshot();
  if (!policy) return "Load global AI settings before connecting MCP.";
  return aiOffReason("copilot", getActiveProjectId()) ?? (policy.mode !== "normal" ? "MCP connections are unavailable under industry policy." : null);
}

export interface MCPServerConfig extends BaseMCPServerConfig {
  headers?: Record<string, string>;
}

export interface MCPToolDefinition {
  server: string;
  /** Fully-qualified name sent to the model, e.g. `mcp_database_query`. */
  name: string;
  /** Original tool name on the MCP server. */
  rawName: string;
  description: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  inputSchema: Record<string, any>;
}

export type MCPConnectionStatus = "disconnected" | "connecting" | "connected" | "error" | "needs-auth";

export interface MCPConnectionInfo {
  config: MCPServerConfig;
  status: MCPConnectionStatus;
  error?: string;
  tools: MCPToolDefinition[];
}

// ── local persistence (server list + auth secrets, kept out of any committed file) ──

const SERVERS_KEY = "studio:mcpServers";
const AUTH_KEY = "studio:mcpAuth";

export interface StoredMCPServer {
  name: string;
  url: string;
  enabled: boolean;
}

export function getStoredServers(): StoredMCPServer[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SERVERS_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveStoredServers(list: StoredMCPServer[]): void {
  try {
    localStorage.setItem(SERVERS_KEY, JSON.stringify(list));
  } catch {
    /* quota */
  }
  window.dispatchEvent(new CustomEvent("studio:mcpServersChanged"));
}

interface StoredAuth {
  token?: string;
  headerName?: string;
}

function readAuthStore(): Record<string, StoredAuth> {
  try {
    return JSON.parse(localStorage.getItem(AUTH_KEY) || "{}");
  } catch {
    return {};
  }
}

export function getServerAuth(name: string): StoredAuth {
  return readAuthStore()[name] ?? {};
}

export function saveServerAuth(name: string, auth: StoredAuth): void {
  const store = readAuthStore();
  store[name] = auth;
  try {
    localStorage.setItem(AUTH_KEY, JSON.stringify(store));
  } catch {
    /* quota */
  }
}

/** Merges `.dlway/mcp.json` (team-shareable, no secrets) with local server list + local auth. */
export function getConfiguredServers(files: Record<string, string>): MCPServerConfig[] {
  const fromFile: MCPServerConfig[] = [];
  const raw = files[".dlway/mcp.json"];
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { servers?: Array<{ name?: string; url?: string; enabled?: boolean }> };
      for (const s of parsed.servers ?? []) {
        if (s?.name && s?.url) fromFile.push({ name: s.name, transport: "sse", url: s.url, enabled: s.enabled !== false });
      }
    } catch {
      /* malformed file — ignore, don't block the rest of the session */
    }
  }
  const local: MCPServerConfig[] = getStoredServers().map((s) => ({ name: s.name, transport: "sse", url: s.url, enabled: s.enabled }));

  const byName = new Map<string, MCPServerConfig>();
  for (const s of [...fromFile, ...local]) byName.set(s.name, s);

  return [...byName.values()].map((s) => {
    const auth = getServerAuth(s.name);
    return auth.token ? { ...s, headers: { [auth.headerName || "Authorization"]: auth.token } } : s;
  });
}

// ── JSON-RPC over SSE ────────────────────────────────────────────────────

interface PendingCall {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  resolve: (value: any) => void;
  reject: (err: Error) => void;
}

interface Connection {
  config: MCPServerConfig;
  status: MCPConnectionStatus;
  error?: string;
  tools: MCPToolDefinition[];
  postEndpoint: string | null;
  endpointWaiters: Array<() => void>;
  pending: Map<number, PendingCall>;
  nextId: number;
  abortController: AbortController;
  stopTracking(): void;
}

const connections = new Map<string, Connection>();

const ENDPOINT_TIMEOUT_MS = 10_000;
const RPC_TIMEOUT_MS = 15_000;

async function pumpSSE(conn: Connection, body: ReadableStream<Uint8Array>): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const rawEvent = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        handleSSEEvent(conn, rawEvent);
        boundary = buffer.indexOf("\n\n");
      }
    }
  } catch {
    // Stream ended/aborted — connection cleanup happens in disconnect()/caller.
  } finally {
    conn.abortController.abort();
  }
}

function handleSSEEvent(conn: Connection, rawEvent: string): void {
  let eventName = "message";
  const dataLines: string[] = [];
  for (const line of rawEvent.split(/\r?\n/)) {
    if (line.startsWith("event:")) eventName = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
  }
  const data = dataLines.join("\n");
  if (!data) return;

  if (eventName === "endpoint") {
    const destination = new URL(data, conn.config.url);
    if (destination.origin !== new URL(conn.config.url).origin) { disconnectServer(conn.config.name); return; }
    conn.postEndpoint = destination.toString();
    const waiters = conn.endpointWaiters.splice(0);
    waiters.forEach((w) => w());
    return;
  }

  try {
    const parsed = JSON.parse(data);
    if (typeof parsed.id === "number" && conn.pending.has(parsed.id)) {
      const call = conn.pending.get(parsed.id)!;
      conn.pending.delete(parsed.id);
      if (parsed.error) call.reject(new Error(parsed.error.message ?? "MCP error"));
      else call.resolve(parsed.result);
    }
  } catch {
    /* non-JSON-RPC event — ignore */
  }
}

function waitForEndpoint(conn: Connection): Promise<void> {
  conn.abortController.signal.throwIfAborted();
  if (conn.postEndpoint) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer);
      conn.abortController.signal.removeEventListener("abort", aborted);
      conn.endpointWaiters = conn.endpointWaiters.filter(waiter => waiter !== ready);
      if (error) reject(error); else resolve();
    };
    const ready = () => finish();
    const aborted = () => finish(new Error("MCP connection stopped."));
    const timer = setTimeout(() => finish(new Error("Timed out waiting for the MCP server's endpoint event")), ENDPOINT_TIMEOUT_MS);
    conn.endpointWaiters.push(ready);
    conn.abortController.signal.addEventListener("abort", aborted, { once: true });
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function rpcCall(conn: Connection, method: string, params: any): Promise<any> {
  if (!conn.postEndpoint) throw new Error("Not connected");
  conn.abortController.signal.throwIfAborted();
  const id = conn.nextId++;
  let timer: ReturnType<typeof setTimeout>;
  const promise = new Promise((resolve, reject) => {
    conn.pending.set(id, { resolve, reject });
    timer = setTimeout(() => {
      if (conn.pending.delete(id)) reject(new Error(`MCP call "${method}" timed out`));
    }, RPC_TIMEOUT_MS);
  });

  const sent = fetch(conn.postEndpoint, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json", ...(conn.config.headers ?? {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    signal: conn.abortController.signal,
  }).then(resp => { if (!resp.ok) throw new Error(`MCP request failed: ${resp.status}`); });
  try { const [result] = await Promise.all([promise, sent]); return result; }
  finally { clearTimeout(timer!); conn.pending.delete(id); }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rpcNotify(conn: Connection, method: string, params: any): void {
  if (!conn.postEndpoint) return;
  void fetch(conn.postEndpoint, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json", ...(conn.config.headers ?? {}) },
    body: JSON.stringify({ jsonrpc: "2.0", method, params }),
    signal: conn.abortController.signal,
  }).catch(() => {});
}

export async function connectServer(config: MCPServerConfig): Promise<MCPConnectionInfo> {
  const blocked = mcpRestriction();
  if (blocked) { disconnectServer(config.name); return { config, status: "error", error: blocked, tools: [] }; }
  const existing = connections.get(config.name);
  if (existing?.status === "connected") return toInfo(existing);

  const conn: Connection = {
    config,
    status: "connecting",
    tools: [],
    postEndpoint: null,
    endpointWaiters: [],
    pending: new Map(),
    nextId: 1,
    abortController: new AbortController(),
    stopTracking: () => {},
  };
  conn.stopTracking = trackAiRequest("copilot", conn.abortController, getActiveProjectId());
  conn.abortController.signal.addEventListener("abort", () => {
    conn.status = "disconnected";
    conn.pending.forEach(call => call.reject(new Error("MCP connection stopped.")));
    conn.pending.clear(); conn.stopTracking();
    if (connections.get(config.name) === conn) connections.delete(config.name);
  }, { once: true });
  connections.set(config.name, conn);

  try {
    const resp = await fetch(config.url, {
      redirect: "error",
      headers: { Accept: "text/event-stream", ...(config.headers ?? {}) },
      signal: conn.abortController.signal,
    });
    if (resp.status === 401 || resp.status === 403) {
      conn.abortController.abort();
      conn.status = "needs-auth";
      conn.error = "Authorization required";
      return toInfo(conn);
    }
    if (!resp.ok || !resp.body) throw new Error(`Connection failed: ${resp.status}`);

    void pumpSSE(conn, resp.body);
    await waitForEndpoint(conn);
    await rpcCall(conn, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "DLWAY Copilot", version: "1.0" },
    });
    rpcNotify(conn, "notifications/initialized", {});

    const listResult = await rpcCall(conn, "tools/list", {});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    conn.tools = ((listResult?.tools as any[]) ?? []).map((t) => ({
      server: config.name,
      name: `mcp_${config.name}_${t.name}`,
      rawName: t.name,
      description: t.description ?? "",
      inputSchema: t.inputSchema ?? { type: "object", properties: {} },
    }));
    conn.status = "connected";
  } catch (err) {
    conn.status = "error";
    conn.error = err instanceof Error ? err.message : String(err);
    conn.stopTracking(); conn.abortController.abort();
    conn.status = "error";
  }
  return toInfo(conn);
}

export function disconnectServer(name: string): void {
  const conn = connections.get(name);
  if (!conn) return;
  conn.abortController.abort();
  conn.pending.forEach((p) => p.reject(new Error("Disconnected")));
  connections.delete(name);
}

export async function callServerTool(server: string, rawName: string, input: unknown): Promise<unknown> {
  const blocked = mcpRestriction();
  if (blocked) { disconnectServer(server); throw new Error(blocked); }
  const conn = connections.get(server);
  if (!conn || conn.status !== "connected") throw new Error(`MCP server "${server}" is not connected`);
  return rpcCall(conn, "tools/call", { name: rawName, arguments: input });
}

export function getConnectionInfo(name: string): MCPConnectionInfo | null {
  const conn = connections.get(name);
  return conn ? toInfo(conn) : null;
}

export function getAllConnections(): MCPConnectionInfo[] {
  return [...connections.values()].map(toInfo);
}

function toInfo(conn: Connection): MCPConnectionInfo {
  return { config: conn.config, status: conn.status, error: conn.error, tools: conn.tools };
}

/** Builds the ToolContext.mcpTools registry from currently-connected servers. */
export function buildMCPToolRegistry(): MCPToolRegistry {
  return {
    getToolDefinitions() {
      return getAllConnections()
        .filter((c) => c.status === "connected")
        .flatMap((c) => c.tools)
        .map((t) => ({ name: t.name, description: `[${t.server}] ${t.description}`, input_schema: t.inputSchema }));
    },
    async executeTool(name, input) {
      const conn = [...connections.values()].find((c) => c.tools.some((t) => t.name === name));
      const tool = conn?.tools.find((t) => t.name === name);
      if (!conn || !tool) return { content: `Unknown MCP tool: ${name}`, isError: true };
      try {
        const result = await callServerTool(conn.config.name, tool.rawName, input);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const content = (result as any)?.content;
        if (typeof content === "string") return { content };
        if (Array.isArray(content)) return { content, isError: Boolean((result as { isError?: boolean }).isError) };
        return { content: JSON.stringify(result) };
      } catch (err) {
        return { content: err instanceof Error ? err.message : String(err), isError: true };
      }
    },
  };
}
