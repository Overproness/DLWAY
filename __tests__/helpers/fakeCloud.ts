// Azure Blob Storage and Google Cloud Storage's JSON interface in memory, as `fetch`es, for the Azure and Google clients' tests. Each answers what the real service does for the requests
// the clients make, in the real format (the Azure listing is shaped on Azure Open Datasets' answer to version 2021-08-06, the Google one on a public bucket's, both captured
// 29 Nov 2026), and can be made to refuse the way the real one does. Every request is recorded, so a test can say what was and was not sent.

export interface CloudObject {
  key: string;
  /** Metadata sent with the write, by bare name. */
  metadata?: Record<string, string>;
  bytes: Uint8Array;
  etag: string;
  lastModified: string;
  tier?: string;
}

export interface Recorded {
  method: string;
  url: URL;
  headers: Record<string, string>;
  /** The fetch cache mode asked for: reads must not be answered from the browser's cache. */
  cache?: string;
}

const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

abstract class FakeStore {
  readonly objects = new Map<string, CloudObject>();
  readonly requests: Recorded[] = [];
  /** When false the store answers but sends no CORS permission, so a browser hides the answer. */
  allowsThisSite = true;
  reachable = true;

  put(key: string, content: string | Uint8Array, options: { etag?: string; tier?: string; lastModified?: string } = {}): CloudObject {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    const object: CloudObject = { key, bytes, etag: options.etag ?? `0x8D${(this.objects.size + 1).toString(16).toUpperCase().padStart(13, "0")}`, lastModified: options.lastModified ?? "2026-11-20T10:00:00.000Z", ...(options.tier ? { tier: options.tier } : {}) };
    this.objects.set(key, object);
    return object;
  }

  protected abstract answer(request: Recorded): Response | Promise<Response>;

  get fetch(): typeof fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const headers: Record<string, string> = {};
      new Headers(init?.headers as HeadersInit | undefined).forEach((value, name) => (headers[name.toLowerCase()] = value));
      const recorded: Recorded = { method: init?.method ?? "GET", url, headers, cache: init?.cache };
      this.requests.push(recorded);
      (this as unknown as { body: Uint8Array | null }).body = init?.body ? new Uint8Array(await new Response(init.body).arrayBuffer()) : null;
      if ((init as { mode?: string } | undefined)?.mode === "no-cors") {
        if (!this.reachable) throw new TypeError("fetch failed");
        return new Response(null, { status: 200 });
      }
      if (!this.reachable) throw new TypeError("fetch failed");
      if (!this.allowsThisSite) throw new TypeError("Failed to fetch");
      return this.answer(recorded);
    }) as typeof fetch;
  }

  protected ranged(object: CloudObject, rangeHeader: string | undefined, extra: Record<string, string>): Response {
    const range = /^bytes=(\d+)-(\d+)?$/.exec(rangeHeader ?? "");
    if (!range) return new Response(object.bytes.slice(), { status: 200, headers: { ...extra, "content-length": String(object.bytes.byteLength) } });
    const start = Number(range[1]);
    const end = Math.min(range[2] ? Number(range[2]) : object.bytes.byteLength - 1, object.bytes.byteLength - 1);
    if (start >= object.bytes.byteLength) return this.rangeError();
    const slice = object.bytes.slice(start, end + 1);
    return new Response(slice, { status: 206, headers: { ...extra, "content-length": String(slice.byteLength), "content-range": `bytes ${start}-${end}/${object.bytes.byteLength}` } });
  }

  protected abstract rangeError(): Response;

  /** The keys under a prefix, cut at a delimiter: entries in key order, each an object or a folder. */
  protected entries(prefix: string, delimiter: string): ({ kind: "object"; object: CloudObject } | { kind: "folder"; name: string })[] {
    const out: ({ kind: "object"; object: CloudObject } | { kind: "folder"; name: string })[] = [];
    const seen = new Set<string>();
    for (const key of [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort()) {
      const rest = key.slice(prefix.length);
      const cut = delimiter ? rest.indexOf(delimiter) : -1;
      if (cut >= 0) {
        const name = prefix + rest.slice(0, cut + delimiter.length);
        if (!seen.has(name)) {
          seen.add(name);
          out.push({ kind: "folder", name });
        }
      } else out.push({ kind: "object", object: this.objects.get(key)! });
    }
    return out;
  }
}

/** An Azure storage account with one container. A SAS is accepted when its `sig` matches `sasSignature`; with `publicContainer` a request with no SAS may read too. */
export class FakeAzure extends FakeStore {
  readonly account = "acct";
  readonly endpoint = "https://acct.blob.core.windows.net";
  sasSignature = "goodsig";
  /** What the SAS may do ("rl" = read and list). */
  sasPermissions = "rl";
  publicContainer = false;
  /** The account forbids reading with no key at all (PublicAccessNotPermitted). */
  noPublicAccess = false;
  constructor(readonly container = "data") {
    super();
  }

  private error(status: number, code: string, message: string): Response {
    return new Response(`﻿<?xml version="1.0" encoding="utf-8"?><Error><Code>${code}</Code><Message>${xml(message)}\nRequestId:00000000-0000\nTime:2026-11-29T00:00:00.0000000Z</Message></Error>`, {
      status,
      headers: { "content-type": "application/xml", "x-ms-error-code": code },
    });
  }

  protected rangeError(): Response {
    return this.error(416, "InvalidRange", "The range specified is invalid for the current size of the resource.");
  }

  protected answer(request: Recorded): Response {
    const { url } = request;
    if (!request.headers["x-ms-version"]) return this.error(400, "FeatureVersionMismatch", "The type of a blob in the container is unrecognized by this version.");
    const sig = url.searchParams.get("sig");
    if (sig !== null && sig !== this.sasSignature) return this.error(403, "AuthenticationFailed", "Server failed to authenticate the request. Make sure the value of Authorization header is formed correctly including the signature.");
    const path = decodeURIComponent(url.pathname).replace(/^\//, "");
    const slash = path.indexOf("/");
    const container = slash < 0 ? path : path.slice(0, slash);
    const key = slash < 0 ? null : path.slice(slash + 1);
    if (sig === null) {
      if (this.noPublicAccess) return this.error(409, "PublicAccessNotPermitted", "Public access is not permitted on this storage account.");
      // what Azure answers (version 2021-08-06) to a request with no SAS for a container that is not public, or not there
      if (!this.publicContainer) return this.error(401, "NoAuthenticationInformation", "Server failed to authenticate the request. Please refer to the information in the www-authenticate header.");
    }
    if (container !== this.container) return this.error(404, "ContainerNotFound", "The specified container does not exist.");
    const listing = url.searchParams.get("comp") === "list" && url.searchParams.get("restype") === "container";
    if (sig !== null && listing && !this.sasPermissions.includes("l")) return this.error(403, "AuthorizationPermissionMismatch", "This request is not authorized to perform this operation using this permission.");
    if (sig !== null && !listing && !this.sasPermissions.includes("r")) return this.error(403, "AuthorizationPermissionMismatch", "This request is not authorized to perform this operation using this permission.");
    if (listing) return this.list(url);
    if (request.method === "PUT" || request.method === "HEAD") {
      if (request.method === "PUT") return this.write(request, key ?? "");
      const found = key ? this.objects.get(key) : undefined;
      if (!found) return new Response(null, { status: 404, headers: { "x-ms-error-code": "BlobNotFound" } });
      const meta = Object.fromEntries(Object.entries(found.metadata ?? {}).map(([k, v]) => [`x-ms-meta-${k}`, v]));
      return new Response(null, { status: 200, headers: { ...meta, "content-length": String(found.bytes.byteLength), etag: `"${found.etag}"`, "last-modified": new Date(found.lastModified).toUTCString() } });
    }
    const object = key ? this.objects.get(key) : undefined;
    if (!object) return this.error(404, "BlobNotFound", "The specified blob does not exist.");
    if (object.tier === "Archive") return this.error(409, "BlobArchived", "This operation is not permitted on an archived blob.");
    return this.ranged(object, request.headers.range, { etag: `"${object.etag}"`, "last-modified": new Date(object.lastModified).toUTCString(), "accept-ranges": "bytes" });
  }

  private blocks = new Map<string, Map<string, Uint8Array>>();
  /** The body of the request being answered (set by the fetch wrapper). */
  body: Uint8Array | null = null;

  /** Put Blob, Put Block and Put Block List; If-None-Match: * refuses a name that is taken. A SAS must allow create and write (c, w). */
  private write(request: Recorded, key: string): Response {
    const sig = request.url.searchParams.get("sig");
    if (sig !== null && !(this.sasPermissions.includes("w") || this.sasPermissions.includes("c"))) return this.error(403, "AuthorizationPermissionMismatch", "This request is not authorized to perform this operation using this permission.");
    const comp = request.url.searchParams.get("comp");
    const bytes = this.body ?? new Uint8Array();
    if (comp === "block") {
      const id = request.url.searchParams.get("blockid") ?? "";
      const pending = this.blocks.get(key) ?? new Map<string, Uint8Array>();
      pending.set(id, bytes);
      this.blocks.set(key, pending);
      return new Response(null, { status: 201 });
    }
    if (request.headers["if-none-match"] === "*" && this.objects.has(key)) return this.error(409, "BlobAlreadyExists", "The specified blob already exists.");
    if (comp === "blocklist") {
      const ids = [...new TextDecoder().decode(bytes).matchAll(/<Latest>([^<]+)<\/Latest>/g)].map((m) => m[1]);
      const pending = this.blocks.get(key) ?? new Map();
      const parts = ids.map((id) => pending.get(id) ?? new Uint8Array());
      const whole = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
      let at = 0;
      for (const p of parts) {
        whole.set(p, at);
        at += p.byteLength;
      }
      this.blocks.delete(key);
      const object = this.put(key, whole);
      object.metadata = FakeAzure.metaOf(request.headers);
      return new Response(null, { status: 201, headers: { etag: `"${object.etag}"` } });
    }
    if (request.headers["x-ms-blob-type"] !== "BlockBlob") return this.error(400, "MissingRequiredHeader", "An HTTP header that's mandatory for this request is not specified.");
    const object = this.put(key, bytes);
    object.metadata = FakeAzure.metaOf(request.headers);
    return new Response(null, { status: 201, headers: { etag: `"${object.etag}"` } });
  }

  private static metaOf = (headers: Record<string, string>) => Object.fromEntries(Object.entries(headers).filter(([k]) => k.startsWith("x-ms-meta-")).map(([k, v]) => [k.slice("x-ms-meta-".length), v]));

  private list(url: URL): Response {
    const prefix = url.searchParams.get("prefix") ?? "";
    const delimiter = url.searchParams.get("delimiter") ?? "";
    const max = Number(url.searchParams.get("maxresults") ?? 5000);
    const marker = url.searchParams.get("marker");
    const all = this.entries(prefix, delimiter);
    const start = marker ? Number(atob(marker.replace(/^2!\d+!/, ""))) : 0;
    const page = all.slice(start, start + max);
    const next = start + max < all.length ? `2!12!${btoa(String(start + max))}` : "";
    const blobs = page
      .map((e) =>
        e.kind === "folder"
          ? `<BlobPrefix><Name>${xml(e.name)}</Name></BlobPrefix>`
          : `<Blob><Name>${xml(e.object.key)}</Name><Properties><Creation-Time>Wed, 26 Feb 2020 10:25:49 GMT</Creation-Time><Last-Modified>${new Date(e.object.lastModified).toUTCString()}</Last-Modified><Etag>${e.object.etag}</Etag><Content-Length>${e.object.bytes.byteLength}</Content-Length><Content-Type>application/octet-stream</Content-Type><BlobType>BlockBlob</BlobType><AccessTier>${e.object.tier ?? "Hot"}</AccessTier><AccessTierInferred>true</AccessTierInferred><LeaseStatus>unlocked</LeaseStatus><LeaseState>available</LeaseState><ServerEncrypted>true</ServerEncrypted></Properties><Metadata />${""}</Blob>`,
      )
      .join("");
    const body = `﻿<?xml version="1.0" encoding="utf-8"?><EnumerationResults ServiceEndpoint="${this.endpoint}/" ContainerName="${this.container}">${prefix ? `<Prefix>${xml(prefix)}</Prefix>` : ""}<MaxResults>${max}</MaxResults>${delimiter ? `<Delimiter>${xml(delimiter)}</Delimiter>` : ""}<Blobs>${blobs}</Blobs><NextMarker>${next}</NextMarker></EnumerationResults>`;
    return new Response(body, { status: 200, headers: { "content-type": "application/xml" } });
  }
}

/** Google Cloud Storage's JSON interface for one bucket. A token is accepted when it equals `token`; with `publicBucket` a request with none may read too. */
export class FakeGcs extends FakeStore {
  readonly api = "https://storage.googleapis.com";
  token = "ya29.good-token";
  publicBucket = false;
  /** The bucket makes its readers pay (a requester-pays bucket with no project named). */
  requesterPays = false;
  constructor(readonly bucket = "data") {
    super();
  }

  private error(status: number, message: string, reason: string): Response {
    return new Response(JSON.stringify({ error: { code: status, message, errors: [{ message, domain: "global", reason }] } }), { status, headers: { "content-type": "application/json" } });
  }

  protected rangeError(): Response {
    return this.error(416, "The requested range cannot be satisfied.", "requestedRangeNotSatisfiable");
  }

  body: Uint8Array | null = null;
  private sessions = new Map<string, { name: string; createOnly: boolean; parts: Uint8Array[]; total: number; metadata?: Record<string, string> }>();

  /** A media upload, or a resumable one (opened with POST; parts with Content-Range, 308 until the last). ifGenerationMatch=0 refuses a name that is taken. */
  private upload(request: Recorded, bucket: string, auth: string | undefined): Response {
    if (bucket !== this.bucket) return this.error(404, "The specified bucket does not exist.", "notFound");
    if (auth === undefined) return this.error(401, "Anonymous caller does not have storage.objects.create access.", "required");
    const q = request.url.searchParams;
    const bytes = this.body ?? new Uint8Array();
    const taken = (name: string) => this.objects.has(name);
    const finish = (name: string, createOnly: boolean, data: Uint8Array, metadata?: Record<string, string>) => {
      if (createOnly && taken(name)) return this.error(412, "At least one of the pre-conditions you specified did not hold.", "conditionNotMet");
      const object = this.put(name, data, { etag: `gen-${this.objects.size + 1}` });
      if (metadata) object.metadata = metadata;
      return new Response(JSON.stringify({ name, size: String(data.byteLength), etag: object.etag }), { status: 200 });
    };
    if (q.get("uploadType") === "media") return finish(q.get("name") ?? "", q.get("ifGenerationMatch") === "0", bytes);
    if (q.get("uploadType") === "multipart") {
      // multipart/related: the object's description (JSON), then its bytes
      const boundary = /boundary=([^;]+)/.exec(request.headers["content-type"] ?? "")?.[1] ?? "";
      // one character per byte (TextDecoder's "latin1" is really windows-1252, which changes some bytes)
      let text = "";
      for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
      const parts = text.split(`--${boundary}`).slice(1, -1).map((p) => p.replace(/^\r\n/, "").replace(/\r\n$/, ""));
      const [head, media] = parts.map((p) => p.slice(p.indexOf("\r\n\r\n") + 4));
      const resource = JSON.parse(head) as { name?: string; metadata?: Record<string, string> };
      const raw = Uint8Array.from(media, (c) => c.charCodeAt(0));
      return finish(resource.name ?? "", q.get("ifGenerationMatch") === "0", raw, resource.metadata);
    }
    if (q.get("uploadType") === "resumable" && request.method === "POST") {
      const id = `up-${this.sessions.size + 1}`;
      const resource = JSON.parse(new TextDecoder().decode(bytes) || "{}") as { metadata?: Record<string, string> };
      this.sessions.set(id, { name: q.get("name") ?? "", createOnly: q.get("ifGenerationMatch") === "0", parts: [], total: Number(request.headers["x-upload-content-length"] ?? 0), metadata: resource.metadata });
      return new Response(null, { status: 200, headers: { "x-guploader-uploadid": id } });
    }
    const session = this.sessions.get(q.get("upload_id") ?? "");
    if (!session) return this.error(404, "No such upload", "notFound");
    session.parts.push(bytes);
    const done = session.parts.reduce((n, p) => n + p.byteLength, 0);
    if (done < session.total) return new Response(null, { status: 308, headers: { range: `bytes=0-${done - 1}` } });
    const whole = new Uint8Array(done);
    let at = 0;
    for (const p of session.parts) {
      whole.set(p, at);
      at += p.byteLength;
    }
    this.sessions.delete(q.get("upload_id")!);
    return finish(session.name, session.createOnly, whole, session.metadata);
  }

  protected answer(request: Recorded): Response {
    const { url } = request;
    const auth = request.headers.authorization ?? (url.searchParams.get("access_token") ? `Bearer ${url.searchParams.get("access_token")}` : undefined);
    if (auth !== undefined && auth !== `Bearer ${this.token}`) return this.error(401, "Invalid Credentials", "authError");
    const upload = /^\/upload\/storage\/v1\/b\/([^/]+)\/o$/.exec(url.pathname);
    if (upload) return this.upload(request, decodeURIComponent(upload[1]), auth);
    const meta = /^\/storage\/v1\/b\/([^/]+)\/o\/(.+)$/.exec(url.pathname);
    if (meta && request.method === "GET") {
      const object = this.objects.get(decodeURIComponent(meta[2]));
      if (!object) return this.error(404, "No such object", "notFound");
      return new Response(JSON.stringify({ size: String(object.bytes.byteLength), etag: object.etag, updated: object.lastModified, ...(object.metadata ? { metadata: object.metadata } : {}) }), { status: 200 });
    }
    const list = /^\/storage\/v1\/b\/([^/]+)\/o$/.exec(url.pathname);
    const media = /^\/download\/storage\/v1\/b\/([^/]+)\/o\/(.+)$/.exec(url.pathname);
    const bucket = decodeURIComponent((list ?? media)?.[1] ?? "");
    if (bucket !== this.bucket) return this.error(404, "The specified bucket does not exist.", "notFound");
    if (this.requesterPays) return this.error(400, "Bucket is a requester pays bucket but no user project provided.", "required");
    if (auth === undefined && !this.publicBucket) return this.error(401, "Anonymous caller does not have storage.objects.list access to the Google Cloud Storage bucket. Permission 'storage.objects.list' denied on resource (or it may not exist).", "required");
    if (list) {
      const prefix = url.searchParams.get("prefix") ?? "";
      const delimiter = url.searchParams.get("delimiter") ?? "";
      const max = Number(url.searchParams.get("maxResults") ?? 1000);
      const token = url.searchParams.get("pageToken");
      const all = this.entries(prefix, delimiter);
      const start = token ? Number(atob(token)) : 0;
      const page = all.slice(start, start + max);
      const body: Record<string, unknown> = {};
      const items = page.filter((e) => e.kind === "object").map((e) => (e as { object: CloudObject }).object);
      const prefixes = page.filter((e) => e.kind === "folder").map((e) => (e as { name: string }).name);
      if (items.length) body.items = items.map((o) => ({ name: o.key, size: String(o.bytes.byteLength), etag: o.etag, updated: o.lastModified, storageClass: o.tier ?? "STANDARD", generation: "1506381844656394" }));
      if (prefixes.length) body.prefixes = prefixes;
      if (start + max < all.length) body.nextPageToken = btoa(String(start + max));
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (media && url.searchParams.get("alt") === "media") {
      const object = this.objects.get(decodeURIComponent(media[2]));
      if (!object) return this.error(404, `No such object: ${this.bucket}/${decodeURIComponent(media[2])}`, "notFound");
      return this.ranged(object, request.headers.range, { etag: object.etag, "x-goog-generation": "1506381844656394", "last-modified": new Date(object.lastModified).toUTCString() });
    }
    return this.error(400, "Bad request", "invalid");
  }
}
