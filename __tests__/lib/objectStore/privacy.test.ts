// The promises the cloud-bucket source makes, checked where they could be broken: the client talks to the bucket and to nothing of ours, no route was added to the server for it, the
// core of it stands on its own (no screens, no stores), and nothing about a bucket can ride out inside a usage event.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeEvent } from "../../../lib/analytics/events";
import { scrubText } from "../../../lib/analytics/sanitize";
import { FakeS3 } from "../../helpers/fakeS3";
import { listObjects } from "../../../lib/objectStore/s3Client";
import { ObjectStoreError, type ObjectStoreConnection } from "../../../lib/objectStore/types";

const root = join(__dirname, "..", "..", "..");

function walk(dir: string, accept: (path: string) => boolean, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, accept, out);
    else if (accept(full)) out.push(full);
  }
  return out;
}

describe("no server route for cloud storage", () => {
  const routes = walk(join(root, "app", "api"), (p) => /route\.ts$/.test(p));

  it("added none: no route is named for buckets, and none imports the bucket library", () => {
    expect(routes.length).toBeGreaterThan(10);
    const named = routes.map((p) => relative(root, p).replace(/\\/g, "/")).filter((p) => /bucket|object-?store|\bs3\b|\bgcs\b|\bazure\b|cloud-?storage/i.test(p));
    expect(named).toEqual([]);
    const importing = routes.filter((p) => /objectStore|\/s3Client|sigv4/.test(readFileSync(p, "utf8"))).map((p) => relative(root, p));
    expect(importing).toEqual([]);
  });

  it("keeps the library out of the server-only code too", () => {
    const server = walk(join(root, "lib"), (p) => /\.ts$/.test(p) && /server|route|api/.test(p.replace(root, "")) && !p.includes("objectStore"));
    expect(server.length).toBeGreaterThan(5);
    const importing = server.filter((p) => /from "@\/lib\/objectStore|from "\.\.\/objectStore/.test(readFileSync(p, "utf8"))).map((p) => relative(root, p));
    expect(importing).toEqual([]);
  });
});

describe("the bucket client stands on its own", () => {
  // the client core: signing, requests, parts, addresses, redaction, advice. The job (importJob.ts) and the key store (connections.ts) are the parts that touch browser storage by design.
  const core = ["sigv4.ts", "s3Client.ts", "rangedReader.ts", "parseLocation.ts", "redact.ts", "corsHelp.ts", "types.ts", "selection.ts"];
  for (const file of core) {
    it(`${file} imports no screen, store or framework`, () => {
      const imports = [...readFileSync(join(root, "lib", "objectStore", file), "utf8").matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
      const bad = imports.filter((i) => /^@\/components|^react|datasetStore|project-store|\/store\//.test(i));
      expect(bad).toEqual([]);
    });
  }
});

describe("what could leave in a usage event", () => {
  const connection: ObjectStoreConnection = { id: "c", name: "Lake", provider: "s3", endpoint: "https://store.test", region: "us-east-1", bucket: "payroll-2026", allowWrites: false, createdAt: 0 };

  it("carries no bucket, endpoint or object name from the messages this library raises", async () => {
    const store = new FakeS3("payroll-2026");
    const request = { connection, secret: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" }, fetchImpl: store.fetch };
    const messages: string[] = [];
    store.denyWith = "Access Denied";
    messages.push(((await listObjects(request, { prefix: "hr/salaries-q3.csv" }).catch((e: unknown) => e)) as ObjectStoreError).message);
    store.denyWith = null;
    store.allowsThisSite = false;
    messages.push(((await listObjects(request).catch((e: unknown) => e)) as ObjectStoreError).message);
    store.allowsThisSite = true;
    store.reachable = false;
    messages.push(((await listObjects(request).catch((e: unknown) => e)) as ObjectStoreError).message);

    for (const message of messages) {
      for (const event of ["client_error", "user_error"] as const) {
        const recorded = normalizeEvent({ name: event, props: { module: "datahub", kind: "ObjectStoreError", message } });
        const text = JSON.stringify(recorded);
        for (const leaked of ["payroll-2026", "store.test", "salaries", "AKIDEXAMPLE", "wJalrXUtn", "X-Amz"]) expect(text).not.toContain(leaked);
      }
    }
  });

  it("scrubs a signed link, whole", () => {
    const link = "https://payroll-2026.s3.eu-west-1.amazonaws.com/hr/salaries.csv?X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE";
    expect(scrubText(`Failed: ${link}`, 400)).toBe("Failed: <url>");
  });
});
