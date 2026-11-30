// A bucket in memory, as a `fetch`: what the cloud-bucket tests talk to instead of a network. It answers what an S3-compatible store does for the requests the client makes (a listing with a
// prefix, a delimiter and pages, a whole or ranged read with ETag and Content-Range) and can be made to misbehave the way a real one does: a busy store, a dropped connection, an object
// replaced between two reads, a bucket that does not allow this site (CORS), a store that ignores Range, a wrong region.
//
// It does not verify signatures (the signer is checked against AWS's own examples and the AWS SDK elsewhere); it records every request so a test can say what was and was not sent.

export interface FakeObject {
  key: string;
  /** x-amz-meta-… sent with the put, by bare name. */
  metadata?: Record<string, string>;
  bytes: Uint8Array;
  etag: string;
  lastModified: string;
  storageClass?: string;
}

export interface RecordedRequest {
  method: string;
  url: URL;
  headers: Record<string, string>;
  /** `no-cors`, for the reachability probe. */
  mode?: string;
}

export type Fault = "network" | "busy" | "cors";

const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const encodeKey = (key: string) => encodeURIComponent(key).replace(/%20/g, "+").replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export class FakeS3 {
  readonly objects = new Map<string, FakeObject>();
  readonly requests: RecordedRequest[] = [];
  /** The address the client is pointed at (path style: `<endpoint>/<bucket>/<key>`). */
  readonly endpoint = "https://store.test";
  constructor(readonly bucket = "data") {}

  /** When false, the store is not reached at all (no answer to anything). */
  reachable = true;
  /** When false the store answers but sends no CORS permission, so a browser hides the answer from the page. */
  allowsThisSite = true;
  /** The store answers a ranged request with the whole object and a 200. */
  ignoresRange = false;
  /** An AccessDenied for everything, with this message. */
  denyWith: string | null = null;
  /** A wrong-region answer naming the real region. */
  wrongRegion: string | null = null;
  /** Does not honour encoding-type=url, as some stores do not. */
  ignoresEncodingType = false;
  /** Faults handed out to the next requests for an object, in order. */
  private faults: { match: (r: RecordedRequest) => boolean; fault: Fault; times: number }[] = [];
  /** Called with each object read, before the answer, so a test can replace the object between two parts. */
  onRead: ((request: RecordedRequest, partNumber: number) => void) | null = null;
  private reads = 0;
  inFlight = 0;
  maxInFlight = 0;
  /** Added to every read so that concurrent reads overlap. */
  readDelayMs = 0;
  /** A wait for particular objects, so one can finish well before another. */
  readDelayFor: ((key: string) => number) | null = null;

  put(key: string, content: string | Uint8Array, options: { etag?: string; storageClass?: string; lastModified?: string } = {}): FakeObject {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    const object: FakeObject = { key, bytes, etag: options.etag ?? `etag-${key.length}-${bytes.byteLength}-${this.objects.size}`, lastModified: options.lastModified ?? "2026-11-20T10:00:00.000Z", ...(options.storageClass ? { storageClass: options.storageClass } : {}) };
    this.objects.set(key, object);
    return object;
  }

  fail(match: (r: RecordedRequest) => boolean, fault: Fault, times = 1): void {
    this.faults.push({ match, fault, times });
  }

  get fetch(): typeof fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const headers: Record<string, string> = {};
      new Headers(init?.headers as HeadersInit | undefined).forEach((value, name) => (headers[name.toLowerCase()] = value));
      const recorded: RecordedRequest = { method: init?.method ?? "GET", url, headers, mode: (init as { mode?: string } | undefined)?.mode };
      this.requests.push(recorded);
      if (init?.signal?.aborted) throw init.signal.reason ?? new DOMException("aborted", "AbortError");

      // the reachability probe of a bare origin (mode no-cors): an opaque answer when the store is up
      if (recorded.mode === "no-cors") {
        if (!this.reachable) throw new TypeError("fetch failed");
        return new Response(null, { status: 200 });
      }
      if (!this.reachable) throw new TypeError("fetch failed");
      if (!this.allowsThisSite) throw new TypeError("Failed to fetch");

      const pending = this.faults.find((f) => f.times > 0 && f.match(recorded));
      if (pending) {
        pending.times--;
        if (pending.fault === "network") throw new TypeError("fetch failed");
        if (pending.fault === "cors") throw new TypeError("Failed to fetch");
        return this.error(503, "SlowDown", "Please reduce your request rate.");
      }
      if (this.wrongRegion) return this.error(400, "AuthorizationQueryParametersError", `the region 'us-east-1' is wrong; expecting '${this.wrongRegion}'`, `<Region>${this.wrongRegion}</Region>`);
      if (this.denyWith) return this.error(403, "AccessDenied", this.denyWith);

      // Amazon's own addresses name the bucket in the host (bucket.s3.<region>.amazonaws.com/key); the fake answers those as if they were path style
      const virtualHost = url.hostname === `${this.bucket}.s3.amazonaws.com` || url.hostname.startsWith(`${this.bucket}.s3.`) || url.hostname.startsWith(`${this.bucket}.s3-`);
      const path = virtualHost ? `/${this.bucket}${decodeURIComponent(url.pathname)}` : decodeURIComponent(url.pathname);
      const prefixPath = `/${this.bucket}/`;
      if (!path.startsWith(prefixPath) && path !== `/${this.bucket}`) return this.error(404, "NoSuchBucket", "The specified bucket does not exist");
      const key = path.slice(prefixPath.length);
      if (key === "") return this.list(url);
      if (recorded.method === "PUT" || recorded.method === "POST" || recorded.method === "DELETE") return this.write(recorded, key, init?.body);
      return this.read(recorded, key, init?.signal ?? undefined);
    }) as typeof fetch;
  }

  private error(status: number, code: string, message: string, extra = ""): Response {
    return new Response(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${xml(message)}</Message>${extra}</Error>`, { status, headers: { "content-type": "application/xml" } });
  }

  private list(url: URL): Response {
    const prefix = url.searchParams.get("prefix") ?? "";
    const delimiter = url.searchParams.get("delimiter") ?? "";
    const maxKeys = Number(url.searchParams.get("max-keys") ?? 1000);
    const token = url.searchParams.get("continuation-token");
    const encoding = url.searchParams.get("encoding-type") === "url" && !this.ignoresEncodingType;
    const show = (text: string) => xml(encoding ? encodeKey(text) : text);

    const keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
    // each entry is either an object or a folder (the first folder seen under the prefix), in key order
    const entries: ({ kind: "object"; object: FakeObject } | { kind: "folder"; prefix: string })[] = [];
    const seen = new Set<string>();
    for (const key of keys) {
      const rest = key.slice(prefix.length);
      const cut = delimiter ? rest.indexOf(delimiter) : -1;
      if (cut >= 0) {
        const folder = prefix + rest.slice(0, cut + delimiter.length);
        if (!seen.has(folder)) {
          seen.add(folder);
          entries.push({ kind: "folder", prefix: folder });
        }
      } else entries.push({ kind: "object", object: this.objects.get(key)! });
    }
    // a token as a store makes it: opaque, with characters that need encoding in a query string
    const start = token ? Number(atob(token.replace(/^1\//, "")).split(":")[1]) : 0;
    const page = entries.slice(start, start + maxKeys);
    const truncated = start + maxKeys < entries.length;
    const next = truncated ? `1/${btoa(`pos:${start + maxKeys}:+/=`)}` : null;

    const contents = page
      .filter((e): e is { kind: "object"; object: FakeObject } => e.kind === "object")
      .map((e) => `<Contents><Key>${show(e.object.key)}</Key><LastModified>${e.object.lastModified}</LastModified><ETag>&quot;${e.object.etag}&quot;</ETag><Size>${e.object.bytes.byteLength}</Size><StorageClass>${e.object.storageClass ?? "STANDARD"}</StorageClass></Contents>`)
      .join("");
    const folders = page
      .filter((e): e is { kind: "folder"; prefix: string } => e.kind === "folder")
      .map((e) => `<CommonPrefixes><Prefix>${show(e.prefix)}</Prefix></CommonPrefixes>`)
      .join("");
    const body = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${this.bucket}</Name><Prefix>${show(prefix)}</Prefix><KeyCount>${page.length}</KeyCount><MaxKeys>${maxKeys}</MaxKeys>${delimiter ? `<Delimiter>${xml(delimiter)}</Delimiter>` : ""}${encoding ? "<EncodingType>url</EncodingType>" : ""}<IsTruncated>${truncated}</IsTruncated>${next ? `<NextContinuationToken>${xml(next)}</NextContinuationToken>` : ""}${contents}${folders}</ListBucketResult>`;
    return new Response(body, { status: 200, headers: { "content-type": "application/xml" } });
  }

  /** Uploads in parts, by upload id: the parts so far. */
  private uploads = new Map<string, Map<number, Uint8Array>>();
  private uploadMetadata = new Map<string, Record<string, string>>();
  /** Whether a HEAD's x-amz-meta-… headers reach the page (a CORS rule that does not expose them hides them). */
  exposesMetadata = true;
  private static metaOf = (headers: Record<string, string>) => Object.fromEntries(Object.entries(headers).filter(([k]) => k.startsWith("x-amz-meta-")).map(([k, v]) => [k.slice("x-amz-meta-".length), v]));
  private nextEtag = 1;

  /** A put (create-only with If-None-Match: *), a multipart upload (start, part, finish, abort), a delete. */
  private async write(recorded: RecordedRequest, key: string, body: BodyInit | null | undefined): Promise<Response> {
    const bytes = body === undefined || body === null ? new Uint8Array() : typeof body === "string" ? new TextEncoder().encode(body) : body instanceof Uint8Array ? body : new Uint8Array(await new Response(body).arrayBuffer());
    const q = recorded.url.searchParams;
    const exists = this.objects.has(key);
    if (recorded.method === "DELETE") {
      if (q.has("uploadId")) this.uploads.delete(q.get("uploadId")!);
      else this.objects.delete(key);
      return new Response(null, { status: 204 });
    }
    if (recorded.method === "POST" && q.has("uploads")) {
      const id = `upload-${this.uploads.size + 1}`;
      this.uploads.set(id, new Map());
      this.uploadMetadata.set(id, FakeS3.metaOf(recorded.headers));
      return new Response(`<?xml version="1.0" encoding="UTF-8"?><InitiateMultipartUploadResult><Bucket>${this.bucket}</Bucket><Key>${xml(key)}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`, { status: 200 });
    }
    if (recorded.method === "PUT" && q.has("partNumber")) {
      const parts = this.uploads.get(q.get("uploadId") ?? "");
      if (!parts) return this.error(404, "NoSuchUpload", "The specified upload does not exist.");
      parts.set(Number(q.get("partNumber")), bytes);
      return new Response(null, { status: 200, headers: { etag: `"part-${q.get("partNumber")}"` } });
    }
    if (recorded.headers["if-none-match"] === "*" && exists) return this.error(412, "PreconditionFailed", "At least one of the pre-conditions you specified did not hold");
    if (recorded.method === "POST" && q.has("uploadId")) {
      const parts = this.uploads.get(q.get("uploadId")!);
      if (!parts) return this.error(404, "NoSuchUpload", "The specified upload does not exist.");
      const ordered = [...parts.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
      const whole = new Uint8Array(ordered.reduce((n, p) => n + p.byteLength, 0));
      let at = 0;
      for (const p of ordered) {
        whole.set(p, at);
        at += p.byteLength;
      }
      this.uploads.delete(q.get("uploadId")!);
      const object = this.put(key, whole, { etag: `multi-${this.nextEtag++}-${ordered.length}` });
      object.metadata = this.uploadMetadata.get(q.get("uploadId")!) ?? {};
      return new Response(`<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUploadResult><Key>${xml(key)}</Key><ETag>&quot;${object.etag}&quot;</ETag></CompleteMultipartUploadResult>`, { status: 200, headers: { etag: `"${object.etag}"` } });
    }
    const object = this.put(key, bytes, { etag: `put-${this.nextEtag++}` });
    object.metadata = FakeS3.metaOf(recorded.headers);
    return new Response(null, { status: 200, headers: { etag: `"${object.etag}"` } });
  }

  private async read(recorded: RecordedRequest, key: string, signal?: AbortSignal): Promise<Response> {
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      const wait = this.readDelayMs + (this.readDelayFor?.(key) ?? 0);
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      if (signal?.aborted) throw signal.reason ?? new DOMException("aborted", "AbortError");
      this.onRead?.(recorded, ++this.reads);
      const object = this.objects.get(key);
      if (!object) return this.error(404, "NoSuchKey", "The specified key does not exist.");
      const headers: Record<string, string> = { etag: `"${object.etag}"`, "accept-ranges": "bytes", "last-modified": object.lastModified };
      const range = /^bytes=(\d+)-(\d+)?$/.exec(recorded.headers.range ?? "");
      const meta = this.exposesMetadata ? Object.fromEntries(Object.entries(object.metadata ?? {}).map(([k, v]) => [`x-amz-meta-${k}`, v])) : {};
      if (recorded.method === "HEAD") return new Response(null, { status: 200, headers: { ...headers, ...meta, "content-length": String(object.bytes.byteLength) } });
      if (!range || this.ignoresRange) return new Response(object.bytes.slice(), { status: 200, headers: { ...headers, "content-length": String(object.bytes.byteLength) } });
      const start = Number(range[1]);
      const end = Math.min(range[2] ? Number(range[2]) : object.bytes.byteLength - 1, object.bytes.byteLength - 1);
      if (start >= object.bytes.byteLength) return this.error(416, "InvalidRange", "The requested range is not satisfiable");
      const slice = object.bytes.slice(start, end + 1);
      return new Response(slice, { status: 206, headers: { ...headers, "content-length": String(slice.byteLength), "content-range": `bytes ${start}-${end}/${object.bytes.byteLength}` } });
    } finally {
      this.inFlight--;
    }
  }
}

/** Bytes that are not all the same, so a part read from the wrong place shows. */
export function patterned(size: number, seed = 1): Uint8Array {
  const bytes = new Uint8Array(size);
  let x = seed;
  for (let i = 0; i < size; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    bytes[i] = x & 0xff;
  }
  return bytes;
}

export async function drain(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}
