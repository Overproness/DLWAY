import { NextRequest } from "next/server";
import WebSocket, { type RawData } from "ws";
import { requireUser } from "@/lib/api-auth";
import { assertInternalRuntime } from "@/lib/ai/server-network";
import { assertSafeExternalUrl } from "@/lib/net/ssrf-guard";
import { rateLimit } from "@/lib/rate-limit";
import {
  jupyterEndpoint,
  jupyterWebSocketEndpoint,
} from "@/lib/runtime/jupyter/connection";
import {
  decodeJupyterMessage,
  encodeJupyterMessage,
  completeRequest,
  executeRequest,
  newMessageId,
  notebookMessage,
  textFromMimeBundle,
} from "@/lib/runtime/jupyter/protocol";
import type {
  JupyterConnectionConfig,
  JupyterExecutionEvent,
  JupyterKernelInfo,
} from "@/lib/runtime/jupyter/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_SYNC_FILES = 300;
const MAX_SYNC_BYTES = 4 * 1024 * 1024;
const MAX_EXECUTION_MS = 290_000;

type RelayConfig = Pick<JupyterConnectionConfig, "baseUrl" | "token" | "query" | "kernelName">;

interface RequestBody {
  action?: "connect" | "execute" | "complete" | "interrupt" | "restart" | "sync" | "pull";
  /** Send the kernel's messages as they are (the notebook editor). */
  messages?: boolean;
  cursor?: number;
  connection?: RelayConfig;
  kernelId?: string;
  code?: string;
  timeoutMs?: number;
  files?: Record<string, string>;
  deletions?: string[];
  remoteRoot?: string;
  remotePath?: string;
}

function isRelayConfig(value: unknown): value is RelayConfig {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.baseUrl === "string" &&
    typeof item.token === "string" &&
    typeof item.kernelName === "string" &&
    Array.isArray(item.query) &&
    item.query.every(
      (pair) => Array.isArray(pair) && pair.length === 2 && pair.every((part) => typeof part === "string"),
    )
  );
}

function authHeaders(config: RelayConfig): HeadersInit {
  return {
    Accept: "application/json",
    ...(config.token ? { Authorization: `token ${config.token}` } : {}),
  };
}

async function validateTarget(config: RelayConfig): Promise<string | null> {
  const result = await assertSafeExternalUrl(config.baseUrl, { allowedProtocols: ["https:"] });
  return result.ok ? null : result.error;
}

async function jupyterFetch(
  config: RelayConfig,
  path: string,
  init: RequestInit = {},
  redirects = 0,
): Promise<Response> {
  const url = jupyterEndpoint(config, path);
  const response = await fetch(url, {
    ...init,
    redirect: "manual",
    headers: { ...authHeaders(config), ...init.headers },
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location");
    if (!location || redirects >= 2) throw new Error("The Jupyter server redirected too many times.");
    const next = new URL(location, url);
    if (next.origin !== url.origin) throw new Error("The Jupyter server redirected to another host.");
    return jupyterFetch(
      { ...config, baseUrl: `${next.origin}${next.pathname.replace(/\/$/, "")}`, query: [...next.searchParams.entries()] },
      "",
      init,
      redirects + 1,
    );
  }
  return response;
}

async function responseError(response: Response, fallback: string): Promise<Error> {
  let detail = "";
  try {
    const body = (await response.json()) as { message?: string; reason?: string };
    detail = body.message || body.reason || "";
  } catch {
    // Keep remote HTML/error documents out of our own response.
  }
  return new Error(`${fallback} (${response.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`);
}

function toKernelInfo(value: unknown): JupyterKernelInfo {
  const item = (value ?? {}) as Record<string, unknown>;
  return {
    id: String(item.id ?? ""),
    name: String(item.name ?? "python3"),
    executionState: typeof item.execution_state === "string" ? item.execution_state : undefined,
    connections: typeof item.connections === "number" ? item.connections : undefined,
  };
}

async function connectKernel(config: RelayConfig): Promise<JupyterKernelInfo> {
  const existingResponse = await jupyterFetch(config, "/api/kernels");
  if (existingResponse.ok) {
    const existing = (await existingResponse.json()) as unknown[];
    const first = Array.isArray(existing) ? existing.map(toKernelInfo).find((kernel) => kernel.id) : undefined;
    // Hosted notebook providers generally start one kernel with the session. Reusing it is what
    // makes variables and mounted datasets visible in both frontends and avoids consuming a
    // second provider allocation.
    if (first) return first;
  } else if (existingResponse.status === 401 || existingResponse.status === 403) {
    throw await responseError(existingResponse, "The Jupyter server rejected the URL or token");
  }

  const response = await jupyterFetch(config, "/api/kernels", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: config.kernelName || "python3" }),
  });
  if (!response.ok) throw await responseError(response, "Could not start a Python kernel");
  const kernel = toKernelInfo(await response.json());
  if (!kernel.id) throw new Error("The Jupyter server started a kernel without returning its ID.");
  return kernel;
}

function cleanRemotePath(path: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!normalized || normalized.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error("Remote paths must be relative and may not contain . or .. segments.");
  }
  return normalized;
}

function contentsPath(path: string): string {
  return `/api/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
}

async function ensureDirectory(config: RelayConfig, path: string): Promise<void> {
  const response = await jupyterFetch(config, contentsPath(path), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "directory" }),
  });
  // PUT on an existing directory varies between Notebook/Jupyter Server versions.
  if (!response.ok && response.status !== 400 && response.status !== 409) {
    throw await responseError(response, `Could not create remote directory ${path}`);
  }
}

async function syncFiles(
  config: RelayConfig,
  remoteRootValue: string,
  files: Record<string, string>,
  deletions: string[] = [],
) {
  const entries = Object.entries(files);
  if (entries.length + deletions.length > MAX_SYNC_FILES) throw new Error(`Project sync is limited to ${MAX_SYNC_FILES} file changes per run.`);
  const totalBytes = entries.reduce((sum, [, content]) => sum + Buffer.byteLength(content, "utf8"), 0);
  if (totalBytes > MAX_SYNC_BYTES) throw new Error("Project sync is limited to 4 MB of text per run.");
  const remoteRoot = cleanRemotePath(remoteRootValue);
  const directories = new Set<string>([remoteRoot]);
  const cleaned = entries.map(([path, content]) => {
    const relative = cleanRemotePath(path);
    const full = `${remoteRoot}/${relative}`;
    const parts = full.split("/");
    for (let i = 1; i < parts.length; i++) directories.add(parts.slice(0, i).join("/"));
    return { full, content };
  });
  for (const directory of [...directories].sort((a, b) => a.split("/").length - b.split("/").length)) {
    await ensureDirectory(config, directory);
  }
  for (const file of cleaned) {
    const response = await jupyterFetch(config, contentsPath(file.full), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "file", format: "text", content: file.content }),
    });
    if (!response.ok) throw await responseError(response, `Could not upload ${file.full}`);
  }
  for (const deletion of deletions) {
    const full = `${remoteRoot}/${cleanRemotePath(deletion)}`;
    const response = await jupyterFetch(config, contentsPath(full), { method: "DELETE" });
    if (!response.ok && response.status !== 404) {
      throw await responseError(response, `Could not remove ${full}`);
    }
  }
  return { remoteRoot, files: cleaned.length, deletions: deletions.length, bytes: totalBytes };
}

function rawDataView(data: RawData, isBinary: boolean): string | ArrayBuffer | ArrayBufferView {
  if (!isBinary) return Array.isArray(data) ? Buffer.concat(data).toString("utf8") : Buffer.from(data as ArrayBuffer).toString("utf8");
  if (typeof data === "string") return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return data;
}

/** Asks the kernel what could complete the code at `cursor`. */
function complete(config: RelayConfig, kernelId: string, code: string, cursor: number): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const sessionId = newMessageId();
    const msgId = newMessageId();
    const socket = new WebSocket(jupyterWebSocketEndpoint(config, kernelId, sessionId), {
      headers: config.token ? { Authorization: `token ${config.token}` } : undefined,
      handshakeTimeout: 8_000,
      maxPayload: 4 * 1024 * 1024,
    });
    socket.binaryType = "arraybuffer";
    const finish = (content: Record<string, unknown>) => {
      clearTimeout(timer);
      try { socket.close(); } catch {}
      resolve(content);
    };
    const timer = setTimeout(() => finish({}), 8_000);
    socket.on("open", () => socket.send(encodeJupyterMessage(completeRequest(code, cursor, sessionId, msgId))));
    socket.on("message", (raw, isBinary) => {
      try {
        const message = decodeJupyterMessage(rawDataView(raw, isBinary));
        if (message.parent_header.msg_id === msgId && message.header.msg_type === "complete_reply") finish(message.content);
      } catch {
        finish({});
      }
    });
    socket.on("error", () => finish({}));
  });
}

function executionStream(config: RelayConfig, kernelId: string, code: string, timeoutMs: number, messages = false): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const sessionId = newMessageId();
      const msgId = newMessageId();
      const wsUrl = jupyterWebSocketEndpoint(config, kernelId, sessionId);
      let socket: WebSocket | null = null;
      let closed = false;
      let sawBusy = false;

      const emit = (event: JupyterExecutionEvent) => {
        if (!closed) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      const finish = (event?: JupyterExecutionEvent) => {
        if (closed) return;
        if (event) emit(event);
        closed = true;
        clearTimeout(timer);
        try { socket?.close(); } catch {}
        controller.close();
      };
      const timer = setTimeout(
        () => finish({ type: "disconnected", message: "Remote execution timed out. The kernel may still be running." }),
        Math.min(Math.max(timeoutMs, 1_000), MAX_EXECUTION_MS),
      );

      socket = new WebSocket(wsUrl, {
        headers: config.token ? { Authorization: `token ${config.token}` } : undefined,
        handshakeTimeout: 20_000,
        maxPayload: 32 * 1024 * 1024,
      });
      socket.binaryType = "arraybuffer";
      socket.on("open", () => {
        socket?.send(encodeJupyterMessage(executeRequest(code, sessionId, msgId)));
      });
      socket.on("message", (raw, isBinary) => {
        let message;
        try {
          message = decodeJupyterMessage(rawDataView(raw, isBinary));
        } catch {
          finish({ type: "disconnected", message: "The server returned an unsupported Jupyter websocket frame." });
          return;
        }
        if (message.parent_header.msg_id !== msgId) return;
        const type = String(message.header.msg_type ?? "");
        const content = message.content;
        if (type === "status") {
          const state = String(content.execution_state ?? "");
          emit({ type: "status", state });
          if (state === "busy") sawBusy = true;
          if (state === "idle" && sawBusy) finish({ type: "done" });
          return;
        }
        if (messages) {
          const shown = notebookMessage(type, content);
          if (shown) emit({ type: "message", ...shown });
          return;
        }
        if (type === "stream") {
          const value = content.text;
          emit({ type: "output", text: Array.isArray(value) ? value.join("") : String(value ?? "") });
          return;
        }
        if (type === "error") {
          const traceback = Array.isArray(content.traceback) ? content.traceback.join("\n") : "";
          emit({ type: "error", text: traceback || String(content.evalue ?? "Remote Python execution failed.") });
          return;
        }
        if (type === "display_data" || type === "execute_result") {
          const data = content.data && typeof content.data === "object" ? content.data as Record<string, unknown> : {};
          const image = data["image/png"];
          if (typeof image === "string") emit({ type: "image", data: image, mediaType: "image/png" });
          const text = textFromMimeBundle(data);
          if (text) emit({ type: "output", text: `${text}\n` });
          emit({ type: "display", data });
        }
      });
      socket.on("error", () => {
        finish({ type: "disconnected", message: "Could not open the Jupyter kernel channel. Check the URL, token, and server status." });
      });
      socket.on("close", () => {
        if (!closed) finish({ type: "disconnected", message: "The remote kernel disconnected before execution finished." });
      });
    },
  });
}

export async function POST(request: NextRequest) {
  const auth = await requireUser(request);
  if (!auth.ok) return auth.response;
  if (!rateLimit(`jupyter-relay:${auth.user.id}`, 120, 60_000)) {
    return Response.json({ error: "Remote compute rate limit exceeded. Try again in a minute." }, { status: 429 });
  }

  let body: RequestBody;
  try {
    body = await request.json() as RequestBody;
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!body.action || !isRelayConfig(body.connection)) {
    return Response.json({ error: "A valid action and Jupyter connection are required." }, { status: 400 });
  }
  try { await assertInternalRuntime(auth.user.id, body.connection.baseUrl); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Compute destination blocked." }, { status: 403 }); }
  const targetError = await validateTarget(body.connection);
  if (targetError) return Response.json({ error: `Unsafe Jupyter URL: ${targetError}` }, { status: 400 });

  try {
    if (body.action === "connect") {
      const kernel = await connectKernel(body.connection);
      return Response.json({ kernel });
    }
    if (body.action === "execute") {
      if (!body.kernelId) return Response.json({ error: "A kernel ID is required." }, { status: 400 });
      if (typeof body.code !== "string") return Response.json({ error: "Python code is required." }, { status: 400 });
      return new Response(executionStream(body.connection, body.kernelId, body.code, body.timeoutMs ?? 120_000, body.messages === true), {
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-store, no-transform",
        },
      });
    }
    if (body.action === "complete") {
      if (!body.kernelId) return Response.json({ error: "A kernel ID is required." }, { status: 400 });
      if (typeof body.code !== "string" || typeof body.cursor !== "number") return Response.json({ error: "Code and a cursor position are required." }, { status: 400 });
      return Response.json(await complete(body.connection, body.kernelId, body.code, body.cursor));
    }
    if (body.action === "interrupt" || body.action === "restart") {
      if (!body.kernelId) return Response.json({ error: "A kernel ID is required." }, { status: 400 });
      const response = await jupyterFetch(
        body.connection,
        `/api/kernels/${encodeURIComponent(body.kernelId)}/${body.action}`,
        { method: "POST" },
      );
      if (!response.ok) throw await responseError(response, `Could not ${body.action} the kernel`);
      return Response.json({ ok: true });
    }
    if (body.action === "sync") {
      if (!body.remoteRoot || !body.files) return Response.json({ error: "A remote root and project files are required." }, { status: 400 });
      return Response.json(await syncFiles(body.connection, body.remoteRoot, body.files, body.deletions));
    }
    if (body.action === "pull") {
      if (!body.remotePath) return Response.json({ error: "A remote path is required." }, { status: 400 });
      const path = cleanRemotePath(body.remotePath);
      const response = await jupyterFetch(body.connection, `${contentsPath(path)}?content=1&format=text`);
      if (!response.ok) throw await responseError(response, `Could not read ${path}`);
      const model = await response.json() as { type?: string; format?: string; content?: unknown };
      if (model.type !== "file" || typeof model.content !== "string") throw new Error("The remote path is not a text file.");
      if (Buffer.byteLength(model.content, "utf8") > MAX_SYNC_BYTES) throw new Error("Remote files larger than 4 MB cannot be pulled into the browser editor.");
      return Response.json({ path, content: model.content });
    }
    return Response.json({ error: "Unsupported Jupyter action." }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The Jupyter request failed.";
    return Response.json({ error: message.replace(/token=[^&\s]+/gi, "token=****") }, { status: 502 });
  }
}
