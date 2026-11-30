// Our SigV4 signer against an independent one: the AWS SDK's own (@smithy/signature-v4, which the repository already has through @aws-sdk/client-s3). For a spread of requests — every method
// the bucket client uses, keys with spaces and symbols and accents, query strings, a port, a session token, extra headers — both are asked to sign the same thing at the same moment and
// must give the same signature. A signer that agrees with the SDK's on all of these is signing the way a store verifies, which a single published example cannot show on its own.

import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { encodePath, sha256Hex, signRequest } from "../../../lib/objectStore/sigv4";

const require = createRequire(import.meta.url);
const { SignatureV4 } = require("@smithy/signature-v4") as typeof import("@smithy/signature-v4");
const { HttpRequest } = require("@smithy/protocol-http") as typeof import("@smithy/protocol-http");
const { Sha256 } = require("@aws-crypto/sha256-js") as { Sha256: new (secret?: string | Uint8Array) => unknown };

const credentials = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
const now = new Date("2026-11-23T08:05:09Z");

interface Case {
  name: string;
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  region?: string;
  sessionToken?: string;
}

async function sdkSignature(c: Case): Promise<string> {
  const url = new URL(c.url);
  const query: Record<string, string> = {};
  url.searchParams.forEach((value, key) => (query[key] = value));
  const payloadHash = await sha256Hex(c.body ?? "");
  const signer = new SignatureV4({
    service: "s3",
    region: c.region ?? "us-east-1",
    credentials: { ...credentials, ...(c.sessionToken ? { sessionToken: c.sessionToken } : {}) },
    sha256: Sha256 as never,
    // S3: the path is encoded once, and not normalised
    uriEscapePath: false,
    applyChecksum: false,
  });
  const request = new HttpRequest({
    method: c.method,
    protocol: url.protocol,
    hostname: url.hostname,
    port: url.port ? Number(url.port) : undefined,
    path: url.pathname,
    query,
    headers: { host: url.host, "x-amz-content-sha256": payloadHash, ...(c.headers ?? {}) },
  });
  const signed = await signer.sign(request, { signingDate: now });
  const authorization = String(Object.entries(signed.headers).find(([name]) => name.toLowerCase() === "authorization")?.[1]);
  return /Signature=([0-9a-f]{64})/.exec(authorization)![1];
}

const cases: Case[] = [
  { name: "a plain GET of a key", method: "GET", url: "https://bucket.s3.eu-west-1.amazonaws.com/report.csv", region: "eu-west-1" },
  { name: "a HEAD", method: "HEAD", url: "https://bucket.s3.us-east-1.amazonaws.com/a/b/c.parquet" },
  { name: "a PUT with a body and a content type", method: "PUT", url: "https://bucket.s3.us-east-1.amazonaws.com/exports/weekly/data.csv", body: "id,name\n1,Ana\n", headers: { "content-type": "text/csv" } },
  { name: "a key with spaces, symbols and accents", method: "PUT", url: `https://store.example.com/bucket/${encodePath("reports/2026 Q1/é (final)!*.csv")}`, body: "x", headers: { "content-type": "text/csv" } },
  { name: "a path-style address with a port", method: "PUT", url: "http://127.0.0.1:9000/dlway-test/k.txt", body: "hello" },
  { name: "listing, with parameters out of order", method: "GET", url: "https://bucket.s3.us-east-1.amazonaws.com/?prefix=exports%2F&list-type=2&max-keys=1" },
  { name: "starting a multipart upload (a parameter with no value)", method: "POST", url: "https://bucket.s3.us-east-1.amazonaws.com/big.bin?uploads=", headers: { "content-type": "application/octet-stream" } },
  { name: "a part of a multipart upload", method: "PUT", url: "https://bucket.s3.us-east-1.amazonaws.com/big.bin?partNumber=3&uploadId=abc%2Bdef%2F123", body: "part-bytes" },
  { name: "finishing a multipart upload", method: "POST", url: "https://bucket.s3.us-east-1.amazonaws.com/big.bin?uploadId=abc%2Bdef%2F123", body: "<CompleteMultipartUpload></CompleteMultipartUpload>", headers: { "content-type": "application/xml" } },
  { name: "a create-only PUT carrying a step's metadata (W8)", method: "PUT", url: "https://bucket.s3.us-east-1.amazonaws.com/out/sales.csv", body: "a,b\n1,2\n", headers: { "content-type": "text/csv", "if-none-match": "*", "x-amz-meta-dlway-write": "run-1:save", "x-amz-meta-dlway-step": "def-1/save", "x-amz-meta-dlway-run": "run-1", "x-amz-meta-dlway-sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08" } },
  { name: "starting a multipart upload with metadata", method: "POST", url: "https://bucket.s3.us-east-1.amazonaws.com/big.bin?uploads=", headers: { "content-type": "application/octet-stream", "x-amz-meta-dlway-write": "export:job-7", "x-amz-meta-dlway-step": "export" } },
  { name: "a DELETE", method: "DELETE", url: "https://bucket.s3.us-east-1.amazonaws.com/old/file.txt" },
  { name: "temporary credentials with a session token", method: "GET", url: "https://bucket.s3.us-east-1.amazonaws.com/x", sessionToken: "FQoGZXIvYXdzEJr//////////wEaDBkJ+/token==" },
  { name: "extra x-amz headers and spaces inside a header value", method: "PUT", url: "https://bucket.s3.us-east-1.amazonaws.com/y", body: "y", headers: { "x-amz-meta-note": "two   words", "x-amz-storage-class": "STANDARD_IA" } },
  { name: "a Cloudflare R2 style address in the auto region", method: "PUT", url: "https://0123456789abcdef.r2.cloudflarestorage.com/bucket/out/data.json", body: "{}", region: "auto" },
];

describe("our SigV4 signer against the AWS SDK's", () => {
  for (const c of cases) {
    it(`gives the same signature for ${c.name}`, async () => {
      const ours = await signRequest({
        method: c.method,
        url: c.url,
        headers: c.headers,
        payloadHash: await sha256Hex(c.body ?? ""),
        region: c.region ?? "us-east-1",
        credentials: { ...credentials, ...(c.sessionToken ? { sessionToken: c.sessionToken } : {}) },
        now,
      });
      expect(ours.signature).toBe(await sdkSignature(c));
    });
  }
});
