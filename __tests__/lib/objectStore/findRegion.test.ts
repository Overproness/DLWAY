// Finding an Amazon S3 bucket's region from a browser. Checked against a real bucket (29 Nov 2026): a request to the wrong region is answered with a 301 that carries no CORS
// permission, so the page sees only "failed to fetch", the same as a bucket that does not allow the site, and the region the 301 names can never be read. The right region answers
// readably once the bucket allows the site. This fake behaves that way.

import { describe, expect, it } from "vitest";
import { AWS_REGIONS, findBucketRegion, testConnection, testRead } from "../../../lib/objectStore/s3Client";
import type { ObjectStoreConnection, ObjectStoreRequest } from "../../../lib/objectStore/types";

const secret = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
const emptyListing = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>b</Name><KeyCount>0</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>`;

/** Amazon as a browser sees it: the bucket lives in `home`; `allowsSite` is its CORS rule naming this page. */
function amazon(home: string, allowsSite = true) {
  const asked: URL[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    asked.push(url);
    if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
    if ((init as { mode?: string } | undefined)?.mode === "no-cors") return new Response(null, { status: 200 }); // the reachability probe
    const region = /\.s3\.([a-z0-9-]+)\.amazonaws\.com$/.exec(url.hostname)?.[1];
    if (region !== home || !allowsSite) throw new TypeError("Failed to fetch"); // a 301 with no CORS, or no CORS at all
    return new Response(emptyListing, { status: 200, headers: { "content-type": "application/xml" } });
  }) as typeof fetch;
  return { asked, fetchImpl };
}

const connection = (overrides: Partial<ObjectStoreConnection> = {}): ObjectStoreConnection => ({ id: "c", name: "c", provider: "s3", region: "us-east-1", bucket: "my-data", allowWrites: false, createdAt: 0, ...overrides });

describe("finding the bucket's region", () => {
  it("asks every region and names the one that answers", async () => {
    const { fetchImpl, asked } = amazon("ap-southeast-2");
    const request: ObjectStoreRequest = { connection: connection(), secret, fetchImpl };
    expect(await findBucketRegion(request)).toBe("ap-southeast-2");
    // the region already tried is not asked again, and each link is signed for the region it goes to
    const hosts = asked.map((u) => u.hostname);
    expect(hosts).not.toContain("my-data.s3.us-east-1.amazonaws.com");
    const right = asked.find((u) => u.hostname === "my-data.s3.ap-southeast-2.amazonaws.com")!;
    expect(right.searchParams.get("X-Amz-Credential")).toMatch(/\/ap-southeast-2\/s3\/aws4_request$/);
    expect(right.searchParams.get("max-keys")).toBe("0");
    expect(asked.every((u) => !u.href.includes(secret.secretAccessKey) && !u.href.includes(encodeURIComponent(secret.secretAccessKey)))).toBe(true);
  });

  it("puts a wrong region right when a connection is tried, so the wizard can use it", async () => {
    const { fetchImpl } = amazon("eu-central-1");
    const result = await testRead({ connection: connection(), secret, fetchImpl });
    expect(result).toEqual({ ok: false, kind: "auth", detail: "The bucket is in the region eu-central-1, not us-east-1.", hint: { region: "eu-central-1" } });
    expect(await testRead({ connection: connection({ region: "eu-central-1" }), secret, fetchImpl })).toMatchObject({ ok: true });
  });

  it("names the region when a pipeline's write connection is tried too", async () => {
    const { fetchImpl } = amazon("eu-north-1");
    expect(await testConnection({ connection: connection({ allowWrites: true }), secret, fetchImpl })).toMatchObject({ ok: false, kind: "auth", hint: { region: "eu-north-1" } });
  });

  it("finds a public bucket's region with no key", async () => {
    const { fetchImpl, asked } = amazon("eu-west-2");
    expect(await findBucketRegion({ connection: connection({ anonymous: true }), secret: null, fetchImpl })).toBe("eu-west-2");
    expect(asked.some((u) => u.searchParams.has("X-Amz-Signature"))).toBe(false);
  });

  it("finds nothing when the bucket does not allow this site, and the connection test still says CORS", async () => {
    const { fetchImpl } = amazon("ap-southeast-2", false);
    expect(await findBucketRegion({ connection: connection(), secret, fetchImpl })).toBeNull();
    expect(await testRead({ connection: connection(), secret, fetchImpl })).toMatchObject({ ok: false, kind: "cors" });
  });

  it("does not search for a store with its own address (R2, MinIO, Google), or for a bucket in a region newer than the list", async () => {
    const { fetchImpl, asked } = amazon("ap-southeast-2");
    expect(await findBucketRegion({ connection: connection({ endpoint: "https://acct.r2.cloudflarestorage.com" }), secret, fetchImpl })).toBeNull();
    expect(asked).toHaveLength(0);
    const unlisted = amazon("xx-newplace-1");
    expect(await findBucketRegion({ connection: connection(), secret, fetchImpl: unlisted.fetchImpl })).toBeNull();
    expect(unlisted.asked).toHaveLength(AWS_REGIONS.length - 1);
  });

  it("treats a readable redirect (outside a browser) as 'not here'", async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.hostname.includes(".s3.sa-east-1.")) return new Response(emptyListing, { status: 200 });
      return new Response("<Error><Code>PermanentRedirect</Code></Error>", { status: 301, headers: { "x-amz-bucket-region": "sa-east-1" } });
    }) as typeof fetch;
    expect(await findBucketRegion({ connection: connection(), secret, fetchImpl })).toBe("sa-east-1");
  });
});
