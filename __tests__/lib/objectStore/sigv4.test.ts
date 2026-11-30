// SigV4 against the worked examples AWS publishes for Amazon S3 ("Signature Calculations for the Authorization Header", the examples on the PUT Object, GET Object (with a range), GET
// Bucket lifecycle and GET Bucket (List Objects) pages). Each gives an exact signature for given credentials, date and request; a signer that agrees on every one of them is signing the
// way a store verifies.

import { describe, expect, it } from "vitest";
import { amzDates, encodePath, encodeRfc3986, sha256Hex, signRequest } from "../../../lib/objectStore/sigv4";

const credentials = { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" };
const now = new Date("2013-05-24T00:00:00Z");

describe("SigV4, as AWS documents it", () => {
  it("signs a GET Object with a Range header", async () => {
    const signed = await signRequest({ method: "GET", url: "https://examplebucket.s3.amazonaws.com/test.txt", headers: { Range: "bytes=0-9" }, payloadHash: await sha256Hex(""), region: "us-east-1", credentials, now });
    expect(signed.signature).toBe("f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
    expect(signed.headers.Authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
    expect(signed.headers["x-amz-date"]).toBe("20130524T000000Z");
    expect(Object.keys(signed.headers).some((name) => name.toLowerCase() === "host")).toBe(false); // a browser sets Host itself
  });

  it("signs a PUT Object, with a key that needs encoding and an extra x-amz header", async () => {
    const body = "Welcome to Amazon S3.";
    const signed = await signRequest({
      method: "PUT",
      url: `https://examplebucket.s3.amazonaws.com/${encodePath("test$file.text")}`,
      headers: { date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY" },
      payloadHash: await sha256Hex(body),
      region: "us-east-1",
      credentials,
      now,
    });
    expect(await sha256Hex(body)).toBe("44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072");
    expect(signed.canonicalRequest.split("\n")[1]).toBe("/test%24file.text");
    expect(signed.signature).toBe("98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd");
  });

  it("signs a GET Bucket lifecycle (a query with no value)", async () => {
    const signed = await signRequest({ method: "GET", url: "https://examplebucket.s3.amazonaws.com/?lifecycle", payloadHash: await sha256Hex(""), region: "us-east-1", credentials, now });
    expect(signed.signature).toBe("fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543");
  });

  it("signs a List Objects with query parameters, sorted", async () => {
    const signed = await signRequest({ method: "GET", url: "https://examplebucket.s3.amazonaws.com/?prefix=J&max-keys=2", payloadHash: await sha256Hex(""), region: "us-east-1", credentials, now });
    expect(signed.canonicalRequest.split("\n")[2]).toBe("max-keys=2&prefix=J");
    expect(signed.signature).toBe("34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7");
  });
});

describe("what it is built from", () => {
  it("hashes text and bytes the same way", async () => {
    expect(await sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("encodes as AWS does: capitals, and the characters encodeURIComponent leaves", () => {
    expect(encodeRfc3986("a b/c")).toBe("a%20b%2Fc");
    expect(encodeRfc3986("it's (1)*!")).toBe("it%27s%20%281%29%2A%21");
    expect(encodePath("reports/2026 q1/é.csv")).toBe("reports/2026%20q1/%C3%A9.csv");
    expect(encodeRfc3986("~-_.")).toBe("~-_.");
  });

  it("writes the two dates", () => {
    expect(amzDates(new Date("2026-11-23T08:05:09.123Z"))).toEqual({ amzDate: "20261123T080509Z", dateStamp: "20261123" });
  });

  it("signs the session token of temporary credentials", async () => {
    const signed = await signRequest({ method: "GET", url: "https://b.s3.amazonaws.com/k", payloadHash: await sha256Hex(""), region: "eu-west-1", credentials: { ...credentials, sessionToken: "TOKEN" }, now });
    expect(signed.headers["x-amz-security-token"]).toBe("TOKEN");
    expect(signed.headers.Authorization).toContain("SignedHeaders=host;x-amz-content-sha256;x-amz-date;x-amz-security-token");
  });
});
