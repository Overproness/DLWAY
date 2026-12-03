// Fake Google Drive and Microsoft Graph servers for the cloud-drive tests: enough of each API to describe, list and download files, with byte ranges, expiring download addresses,
// rate limits and tokens that run out. Every request is recorded with its headers, so a test can check what was (and was not) sent where.

import { createHash } from "node:crypto";

export interface SeenRequest {
  url: URL;
  headers: Headers;
}

export interface FakeFile {
  id: string;
  name: string;
  bytes: Uint8Array;
  mimeType: string;
  revision: string;
  canDownload?: boolean;
  trashed?: boolean;
  /** A Google-native file: what each export type gives. */
  exports?: Record<string, Uint8Array>;
  /** OneDrive: which folder it is in. */
  parent?: string;
  folder?: boolean;
}

export const text = (value: string) => new TextEncoder().encode(value);
export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function ranged(bytes: Uint8Array, headers: Headers, extra: Record<string, string> = {}): Response {
  const range = /^bytes=(\d+)-(\d+)$/.exec(headers.get("range") ?? "");
  if (!range) return new Response(bytes.slice().buffer, { status: 200, headers: { "content-length": String(bytes.length), ...extra } });
  const from = Number(range[1]);
  const to = Math.min(Number(range[2]), bytes.length - 1);
  if (from >= bytes.length) return new Response("", { status: 416 });
  const body = bytes.slice(from, to + 1);
  // no Content-Range is named to the page unless the test asks for it: the app has to cope
  return new Response(body.buffer, { status: 206, headers: { "content-length": String(body.length), ...extra } });
}

export class FakeGoogleDrive {
  readonly files = new Map<string, FakeFile>();
  readonly requests: SeenRequest[] = [];
  /** The token Google currently accepts. */
  token = "ya29.TEST-TOKEN";
  /** Answers 429 this many times before serving. */
  rateLimit = 0;
  /** Content-Range named to the page (a server that exposes it). */
  exposeRange = false;

  put(file: Partial<FakeFile> & { id: string; name: string }): FakeFile {
    const full: FakeFile = { bytes: new Uint8Array(0), mimeType: "text/csv", revision: "r1", ...file };
    this.files.set(full.id, full);
    return full;
  }

  private metadata(file: FakeFile) {
    const native = file.mimeType.startsWith("application/vnd.google-apps.");
    return {
      id: file.id,
      name: file.name,
      mimeType: file.mimeType,
      ...(native ? {} : { size: String(file.bytes.length), sha256Checksum: sha256(file.bytes), headRevisionId: file.revision }),
      modifiedTime: native ? file.revision : "2026-01-01T00:00:00Z",
      trashed: !!file.trashed,
      capabilities: { canDownload: file.canDownload !== false },
    };
  }

  readonly fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    this.requests.push({ url, headers });
    if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (url.origin !== "https://www.googleapis.com") return new Response("wrong host", { status: 599 });
    if (headers.get("authorization") !== `Bearer ${this.token}`) return Response.json({ error: { code: 401 } }, { status: 401 });
    if (this.rateLimit > 0) {
      this.rateLimit--;
      return Response.json({ error: { code: 403, errors: [{ reason: "userRateLimitExceeded" }] } }, { status: 403 });
    }
    if (url.pathname === "/drive/v3/about") return Response.json({ user: { emailAddress: "a@example.com", permissionId: "p1" } });
    const match = /^\/drive\/v3\/files\/([^/]+)(\/export)?$/.exec(url.pathname);
    if (!match) return new Response("not found", { status: 404 });
    const file = this.files.get(decodeURIComponent(match[1]));
    if (!file) return Response.json({ error: { code: 404, errors: [{ reason: "notFound" }] } }, { status: 404 });
    if (match[2]) {
      const bytes = file.exports?.[url.searchParams.get("mimeType") ?? ""];
      if (!bytes) return Response.json({ error: { code: 403, errors: [{ reason: "exportSizeLimitExceeded" }] } }, { status: 403 });
      return ranged(bytes, headers);
    }
    if (url.searchParams.get("alt") === "media") {
      const response = ranged(file.bytes, headers);
      if (!this.exposeRange || response.status !== 206) return response;
      const [from] = /^bytes=(\d+)/.exec(headers.get("range")!)!.slice(1).map(Number);
      response.headers.set("content-range", `bytes ${from}-${from + Number(response.headers.get("content-length")) - 1}/${file.bytes.length}`);
      return response;
    }
    return Response.json(this.metadata(file));
  }) as typeof fetch;
}

export class FakeGraph {
  readonly files = new Map<string, FakeFile>();
  readonly requests: SeenRequest[] = [];
  token = "eyJhbGciOiJSUzI1NiJ9.eyJhdWQiOiJncmFwaCJ9.c2lnbmF0dXJlLXRlc3Q";
  driveId = "drive1";
  /** Download addresses handed out so far; the ones in `expired` answer 401. */
  issued = 0;
  readonly expired = new Set<number>();
  pageSize = 2;

  put(file: Partial<FakeFile> & { id: string; name: string }): FakeFile {
    const full: FakeFile = { bytes: new Uint8Array(0), mimeType: "text/csv", revision: "c1", parent: "root", ...file };
    this.files.set(full.id, full);
    return full;
  }

  private item(file: FakeFile) {
    return {
      id: file.id,
      name: file.name,
      ...(file.folder ? { folder: { childCount: 1 } } : { file: { mimeType: file.mimeType }, size: file.bytes.length, cTag: file.revision }),
      lastModifiedDateTime: "2026-01-01T00:00:00Z",
      parentReference: { driveId: this.driveId },
    };
  }

  readonly fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    this.requests.push({ url, headers });
    if (url.hostname === "tenant-my.sharepoint.com") {
      const number = Number(url.searchParams.get("n"));
      const file = this.files.get(url.searchParams.get("id")!);
      if (this.expired.has(number) || !file) return new Response("expired", { status: 401 });
      return ranged(file.bytes, headers);
    }
    if (url.origin !== "https://graph.microsoft.com") return new Response("wrong host", { status: 599 });
    if (headers.get("authorization") !== `Bearer ${this.token}`) return Response.json({ error: { code: "InvalidAuthenticationToken" } }, { status: 401 });
    const children = /^\/v1\.0\/(?:me\/drive\/root|drives\/[^/]+\/items\/([^/]+))\/children$/.exec(url.pathname);
    if (children) {
      const parent = children[1] ?? "root";
      const all = [...this.files.values()].filter((f) => f.parent === parent);
      const skip = Number(url.searchParams.get("$skiptoken") ?? 0);
      const next = skip + this.pageSize < all.length ? `https://graph.microsoft.com${url.pathname}?$skiptoken=${skip + this.pageSize}` : undefined;
      return Response.json({ value: all.slice(skip, skip + this.pageSize).map((f) => this.item(f)), ...(next ? { "@odata.nextLink": next } : {}) });
    }
    const one = /^\/v1\.0\/(?:me\/drive|drives\/[^/]+)\/items\/([^/]+)$/.exec(url.pathname);
    if (one) {
      const file = this.files.get(decodeURIComponent(one[1]));
      if (!file) return Response.json({ error: { code: "itemNotFound" } }, { status: 404 });
      if (url.searchParams.get("select")?.includes("@microsoft.graph.downloadUrl")) {
        this.issued++;
        return Response.json({ id: file.id, "@microsoft.graph.downloadUrl": `https://tenant-my.sharepoint.com/download?id=${file.id}&n=${this.issued}&tempauth=SECRET-TEMPAUTH` });
      }
      return Response.json(this.item(file));
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}
