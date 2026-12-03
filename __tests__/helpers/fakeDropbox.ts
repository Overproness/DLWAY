// A fake Dropbox for the cloud-drive tests: the RPC endpoints on api.dropboxapi.com, downloads on content.dropboxapi.com (byte ranges, and Content-Range named to the page as Dropbox
// does), and the token address. Every request is recorded with its headers, so a test can check what was (and was not) sent where.

import { ranged, sha256, type SeenRequest } from "./fakeDrive";

export interface FakeDropboxFile {
  id: string;
  name: string;
  bytes: Uint8Array;
  rev: string;
  /** The id of the folder it is in; "root" is the top. */
  parent: string;
  folder?: boolean;
  /** False for a Paper doc and the like. */
  downloadable?: boolean;
}

export class FakeDropbox {
  readonly files = new Map<string, FakeDropboxFile>();
  readonly requests: SeenRequest[] = [];
  /** The access token Dropbox currently accepts. */
  token = "sl.TEST-DROPBOX-ACCESS-TOKEN";
  readonly refreshToken = "REFRESH-TEST-TOKEN-0001";
  readonly code = "ONE-TIME-CODE-0001";
  /** Answers 429 (with Retry-After) this many times before serving. */
  rateLimit = 0;
  pageSize = 2;
  /** Content-Range named to the page. Dropbox does name it. */
  exposeRange = true;
  refreshes = 0;
  revoked: string[] = [];
  /** What the token address was last sent. */
  lastTokenRequest: URLSearchParams | null = null;
  /** What sign-in is granted. */
  grantedScope = "account_info.read files.metadata.read files.content.read";

  put(file: Partial<FakeDropboxFile> & { id: string; name: string }): FakeDropboxFile {
    const full: FakeDropboxFile = { bytes: new Uint8Array(0), rev: "015a", parent: "root", ...file };
    this.files.set(full.id, full);
    return full;
  }

  private pathOf(file: FakeDropboxFile): string {
    const parent = this.files.get(file.parent);
    return `${parent ? this.pathOf(parent) : ""}/${file.name}`;
  }

  private entry(file: FakeDropboxFile) {
    const path = this.pathOf(file);
    return file.folder
      ? { ".tag": "folder", id: file.id, name: file.name, path_lower: path.toLowerCase(), path_display: path }
      : {
          ".tag": "file",
          id: file.id,
          name: file.name,
          path_lower: path.toLowerCase(),
          path_display: path,
          rev: file.rev,
          size: file.bytes.length,
          server_modified: "2026-01-01T00:00:00Z",
          client_modified: "2026-01-01T00:00:00Z",
          content_hash: sha256(file.bytes),
          is_downloadable: file.downloadable !== false,
        };
  }

  private find(path: string): FakeDropboxFile | null {
    return this.files.get(path) ?? [...this.files.values()].find((f) => this.pathOf(f).toLowerCase() === path.toLowerCase()) ?? null;
  }

  private descendants(folderId: string, recursive: boolean): FakeDropboxFile[] {
    const direct = [...this.files.values()].filter((f) => f.parent === folderId);
    return recursive ? direct.flatMap((f) => (f.folder ? [f, ...this.descendants(f.id, true)] : [f])) : direct;
  }

  private page(all: FakeDropboxFile[], offset: number, dir: string, recursive: boolean) {
    const slice = all.slice(offset, offset + this.pageSize);
    const more = offset + this.pageSize < all.length;
    return Response.json({ entries: slice.map((f) => this.entry(f)), cursor: encodeURIComponent(JSON.stringify({ dir, recursive, offset: offset + this.pageSize })), has_more: more });
  }

  private notFound() {
    return Response.json({ error_summary: "path/not_found/..", error: { ".tag": "path", path: { ".tag": "not_found" } } }, { status: 409 });
  }

  readonly fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    this.requests.push({ url, headers });
    if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");

    if (url.origin === "https://api.dropboxapi.com" && url.pathname === "/oauth2/token") {
      const form = new URLSearchParams(String(init?.body ?? ""));
      this.lastTokenRequest = form;
      if (form.has("client_secret")) return Response.json({ error: "invalid_request" }, { status: 400 });
      if (form.get("grant_type") === "refresh_token") {
        if (form.get("refresh_token") !== this.refreshToken) return Response.json({ error: "invalid_grant", error_description: "refresh token is invalid or revoked" }, { status: 400 });
        this.refreshes++;
        this.token = `sl.RENEWED-${this.refreshes}`;
        return Response.json({ access_token: this.token, token_type: "bearer", expires_in: 14400 });
      }
      if (form.get("grant_type") === "authorization_code") {
        if (form.get("code") !== this.code || !form.get("code_verifier")) return Response.json({ error: "invalid_grant" }, { status: 400 });
        return Response.json({ access_token: this.token, token_type: "bearer", expires_in: 14400, refresh_token: this.refreshToken, scope: this.grantedScope, account_id: "dbid:AAA111", uid: "1" });
      }
      return Response.json({ error: "unsupported_grant_type" }, { status: 400 });
    }

    const content = url.origin === "https://content.dropboxapi.com";
    if (!content && url.origin !== "https://api.dropboxapi.com") return new Response("wrong host", { status: 599 });
    if (headers.get("authorization") !== `Bearer ${this.token}`) return Response.json({ error_summary: "expired_access_token/", error: { ".tag": "expired_access_token" } }, { status: 401 });
    if (this.rateLimit > 0) {
      this.rateLimit--;
      return Response.json({ error_summary: "too_many_requests/", error: { reason: { ".tag": "too_many_requests" }, retry_after: 2 } }, { status: 429, headers: { "retry-after": "2" } });
    }

    if (content && url.pathname === "/2/files/download") {
      const arg = JSON.parse(headers.get("dropbox-api-arg") ?? "{}") as { path?: string };
      const file = this.find(arg.path ?? "");
      if (!file || file.folder) return this.notFound();
      if (file.downloadable === false) return Response.json({ error_summary: "unsupported_file/..", error: { ".tag": "unsupported_file" } }, { status: 409 });
      const response = ranged(file.bytes, headers, { "dropbox-api-result": JSON.stringify(this.entry(file)) });
      if (!this.exposeRange || response.status !== 206) return response;
      const [from] = /^bytes=(\d+)/.exec(headers.get("range")!)!.slice(1).map(Number);
      response.headers.set("content-range", `bytes ${from}-${from + Number(response.headers.get("content-length")) - 1}/${file.bytes.length}`);
      return response;
    }

    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    switch (url.pathname) {
      case "/2/users/get_current_account":
        return Response.json({ account_id: "dbid:AAA111", email: "a@example.com", name: { display_name: "A Person" } });
      case "/2/auth/token/revoke":
        this.revoked.push(headers.get("authorization") ?? "");
        return Response.json({});
      case "/2/files/get_metadata": {
        const file = this.find(String(body.path ?? ""));
        return file ? Response.json(this.entry(file)) : this.notFound();
      }
      case "/2/files/list_folder": {
        const path = String(body.path ?? "");
        const dir = path === "" ? "root" : this.find(path)?.id;
        if (!dir) return this.notFound();
        return this.page(this.descendants(dir, body.recursive === true), 0, dir, body.recursive === true);
      }
      case "/2/files/list_folder/continue": {
        const cursor = JSON.parse(decodeURIComponent(String(body.cursor))) as { dir: string; recursive: boolean; offset: number };
        return this.page(this.descendants(cursor.dir, cursor.recursive), cursor.offset, cursor.dir, cursor.recursive);
      }
      case "/2/files/search_v2": {
        const query = String(body.query ?? "").toLowerCase();
        const found = [...this.files.values()].filter((f) => f.name.toLowerCase().includes(query));
        return Response.json({ matches: found.map((f) => ({ metadata: { ".tag": "metadata", metadata: this.entry(f) } })), has_more: false });
      }
      default:
        return new Response("not found", { status: 404 });
    }
  }) as typeof fetch;
}
