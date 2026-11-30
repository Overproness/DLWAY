import { describe, expect, it } from "vitest";
import { corsHelp, downloadCommand } from "../../../lib/objectStore/corsHelp";

describe("what a bucket has to allow", () => {
  it("names this site's own address in the rule, and only the methods that reading needs", () => {
    const help = corsHelp({ target: "s3", origin: "https://studio.example.org", bucket: "my-data" });
    const rule = JSON.parse(help.rule) as { AllowedOrigins: string[]; AllowedMethods: string[]; ExposeHeaders: string[] }[];
    expect(rule[0].AllowedOrigins).toEqual(["https://studio.example.org"]);
    expect(rule[0].AllowedMethods).toEqual(["GET", "HEAD"]);
    expect(rule[0].ExposeHeaders).toEqual(expect.arrayContaining(["ETag", "Content-Range", "Content-Length"]));
    expect(help.command).toContain("--bucket my-data");
    expect(JSON.parse(help.file!)).toEqual({ CORSRules: rule });
  });

  it("is right on localhost and on a copy someone hosts themselves", () => {
    expect(corsHelp({ target: "s3", origin: "http://localhost:3010" }).rule).toContain("http://localhost:3010");
    expect(corsHelp({ target: "s3", origin: "https://dlway.my-company.internal" }).rule).toContain("https://dlway.my-company.internal");
  });

  it("adds the write methods only for a connection a pipeline writes to", () => {
    const methods = (write: boolean) => (JSON.parse(corsHelp({ target: "s3", origin: "https://x.test", write }).rule) as { AllowedMethods: string[] }[])[0].AllowedMethods;
    expect(methods(false)).toEqual(["GET", "HEAD"]);
    expect(methods(true)).toEqual(["GET", "HEAD", "PUT", "POST", "DELETE"]);
  });

  it("gives Google's and Azure's own forms", () => {
    const gcs = corsHelp({ target: "gcs", origin: "https://x.test", bucket: "analytics" });
    expect(JSON.parse(gcs.rule)[0]).toMatchObject({ origin: ["https://x.test"], method: ["GET", "HEAD"] });
    expect(gcs.command).toBe("gcloud storage buckets update gs://analytics --cors-file=cors.json");
    const azure = corsHelp({ target: "azure", origin: "https://x.test", account: "acct" });
    expect(azure.command).toContain("az storage cors add --services b");
    expect(azure.command).toContain("--origins https://x.test");
    expect(azure.command).toContain("--account-name acct");
  });

  it("offers the way out for a bucket that cannot be changed", () => {
    expect(downloadCommand({ target: "s3", bucket: "b", prefix: "/exports/" })).toBe("aws s3 sync s3://b/exports/ ./data");
    expect(downloadCommand({ target: "s3", bucket: "b", endpoint: "https://x.r2.cloudflarestorage.com" })).toBe("aws s3 sync s3://b/ ./data --endpoint-url https://x.r2.cloudflarestorage.com");
    expect(downloadCommand({ target: "gcs", bucket: "b", prefix: "p/" })).toBe("gcloud storage cp --recursive gs://b/p/ ./data");
    expect(downloadCommand({ target: "azure", bucket: "c", account: "acct", prefix: "p/" })).toContain("az storage blob download-batch --account-name acct --source c");
  });
});
