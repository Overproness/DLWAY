// Nothing that signs a request may reach a message, a log line or a toast. This plants a signed link, as a store or a browser might echo one back, and fails if any of it survives.

import { describe, expect, it } from "vitest";
import { redactText, redactUrl } from "../../../lib/objectStore/redact";

const planted =
  "https://data.s3.eu-west-1.amazonaws.com/private/report.csv?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20261123%2Feu-west-1%2Fs3%2Faws4_request&X-Amz-Date=20261123T080509Z&X-Amz-Expires=900&X-Amz-SignedHeaders=host&X-Amz-Security-Token=FwoGZXIvYXdzEJr&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404";

describe("redacting what is about to be shown", () => {
  it("cuts an address back to where it points", () => {
    expect(redactUrl(planted)).toBe("https://data.s3.eu-west-1.amazonaws.com/private/report.csv");
    expect(redactUrl("not an address")).toBe("the store");
  });

  it("leaves no part of a signed link in a sentence that holds one", () => {
    const out = redactText(`Reading failed at ${planted}. Try again.`);
    for (const leaked of ["X-Amz-Signature", "aeeed9bb", "AKIAIOSFODNN7EXAMPLE", "FwoGZXIvYXdzEJr", "X-Amz-Credential", "20261123T080509Z"]) expect(out).not.toContain(leaked);
    expect(out).toContain("https://data.s3.eu-west-1.amazonaws.com/private/report.csv");
    expect(out.endsWith(". Try again.")).toBe(true);
  });

  it("removes signing material that is not inside an address", () => {
    const out = redactText("The header was Authorization: AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261123/eu-west-1/s3/aws4_request, SignedHeaders=host;x-amz-date, Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404 and X-Amz-Signature=deadbeef");
    for (const leaked of ["AKIAIOSFODNN7EXAMPLE", "aeeed9bb", "deadbeef"]) expect(out).not.toContain(leaked);
  });

  it("removes an Azure SAS token's signature and leaves ordinary text alone", () => {
    const out = redactText("Failed: https://acct.blob.core.windows.net/c/x.csv?sv=2022-11-02&se=2026-12-01&sp=rl&sig=abc%2Fdef%3D");
    expect(out).not.toContain("abc%2Fdef");
    expect(out).not.toContain("sv=2022");
    expect(redactText("Nothing to hide here: 3 files, max-keys=1.")).toBe("Nothing to hide here: 3 files, max-keys=1.");
  });
});
