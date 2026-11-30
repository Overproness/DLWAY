// A signed link, against AWS's published example and against the AWS SDK's own presigner (@smithy/signature-v4, which the repository already has through @aws-sdk/client-s3). A link is
// what a browser read of a bucket is made of, so it has to be the link a store verifies.

import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { encodePath, presignUrl } from "../../../lib/objectStore/sigv4";

const require = createRequire(import.meta.url);
const { SignatureV4 } = require("@smithy/signature-v4") as typeof import("@smithy/signature-v4");
const { HttpRequest } = require("@smithy/protocol-http") as typeof import("@smithy/protocol-http");
const { Sha256 } = require("@aws-crypto/sha256-js") as { Sha256: new (secret?: string | Uint8Array) => unknown };

describe("a signed link, as AWS documents it", () => {
  it("makes the link of AWS's worked example (GET /test.txt, valid for 24 hours)", async () => {
    const link = await presignUrl({
      method: "GET",
      url: "https://examplebucket.s3.amazonaws.com/test.txt",
      region: "us-east-1",
      credentials: { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
      expiresInSeconds: 86400,
      now: new Date("2013-05-24T00:00:00Z"),
    });
    const url = new URL(link);
    expect(url.searchParams.get("X-Amz-Signature")).toBe("aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404");
    expect(url.searchParams.get("X-Amz-Credential")).toBe("AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(url.origin + url.pathname).toBe("https://examplebucket.s3.amazonaws.com/test.txt");
  });
});

const credentials = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
const now = new Date("2026-11-23T08:05:09Z");

async function sdkLinkSignature(method: string, address: string, region: string, sessionToken?: string): Promise<string> {
  const url = new URL(address);
  const query: Record<string, string> = {};
  url.searchParams.forEach((value, key) => (query[key] = value));
  const signer = new SignatureV4({ service: "s3", region, credentials: { ...credentials, ...(sessionToken ? { sessionToken } : {}) }, sha256: Sha256 as never, uriEscapePath: false, applyChecksum: false });
  const request = new HttpRequest({ method, protocol: url.protocol, hostname: url.hostname, port: url.port ? Number(url.port) : undefined, path: url.pathname, query, headers: { host: url.host, "x-amz-content-sha256": "UNSIGNED-PAYLOAD" } });
  // what the AWS S3 presigner does: the payload is "UNSIGNED-PAYLOAD", named in the signature but not sent as a header or a parameter
  const signed = await signer.presign(request, { signingDate: now, expiresIn: 900, unsignableHeaders: new Set(["x-amz-content-sha256"]), unhoistableHeaders: new Set(["x-amz-content-sha256"]) });
  return String((signed.query as Record<string, string>)["X-Amz-Signature"]);
}

const cases: { name: string; method: "GET" | "HEAD"; url: string; region?: string; sessionToken?: string }[] = [
  { name: "a GET of a key", method: "GET", url: "https://bucket.s3.eu-west-1.amazonaws.com/report.csv", region: "eu-west-1" },
  { name: "a HEAD", method: "HEAD", url: "https://bucket.s3.us-east-1.amazonaws.com/a/b/c.parquet" },
  { name: "a key with spaces, symbols and accents", method: "GET", url: `https://store.example.com/bucket/${encodePath("reports/2026 Q1/é (final)!*.csv")}` },
  { name: "a listing with a prefix, a delimiter and a continuation token", method: "GET", url: "https://bucket.s3.us-east-1.amazonaws.com/?list-type=2&prefix=exports%2F2026%20Q1%2F&delimiter=%2F&continuation-token=1ueGcxLPRx1Tr%2FXYExHnhbYLgveDs2J%2Fwm36Hy4vbOwM%3D&encoding-type=url" },
  { name: "a path-style address with a port", method: "GET", url: "http://127.0.0.1:9000/dlway-test/k.txt" },
  { name: "temporary credentials with a session token", method: "GET", url: "https://bucket.s3.us-east-1.amazonaws.com/x", sessionToken: "FQoGZXIvYXdzEJr//////////wEaDBkJ+/token==" },
  { name: "a Cloudflare R2 style address in the auto region", method: "GET", url: "https://0123456789abcdef.r2.cloudflarestorage.com/bucket/out/data.json", region: "auto" },
];

describe("our signed links against the AWS SDK's", () => {
  for (const c of cases) {
    it(`give the same signature for ${c.name}`, async () => {
      const ours = await presignUrl({ method: c.method, url: c.url, region: c.region ?? "us-east-1", credentials: { ...credentials, ...(c.sessionToken ? { sessionToken: c.sessionToken } : {}) }, expiresInSeconds: 900, now });
      expect(new URL(ours).searchParams.get("X-Amz-Signature")).toBe(await sdkLinkSignature(c.method, c.url, c.region ?? "us-east-1", c.sessionToken));
    });
  }

  it("carries the session token in the link, signed", async () => {
    const link = new URL(await presignUrl({ method: "GET", url: "https://b.s3.amazonaws.com/k", region: "us-east-1", credentials: { ...credentials, sessionToken: "TOKEN" }, now }));
    expect(link.searchParams.get("X-Amz-Security-Token")).toBe("TOKEN");
  });

  it("sends the listing's parameters intact beside the signature", async () => {
    const link = new URL(await presignUrl({ method: "GET", url: "https://b.s3.amazonaws.com/?list-type=2&prefix=a%2Fb%20c%2F", region: "us-east-1", credentials, now }));
    expect(link.searchParams.get("prefix")).toBe("a/b c/");
    expect(link.searchParams.get("list-type")).toBe("2");
  });
});
