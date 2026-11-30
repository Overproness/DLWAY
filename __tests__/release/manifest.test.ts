import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { buildManifest, MANIFEST_PATH } from "../../scripts/release-manifest.mjs";

const run = promisify(execFile);
const verifyScript = join(__dirname, "..", "..", "scripts", "verify-deployment.mjs");

let dir: string;
let server: Server;
let origin: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "dlway-manifest-"));
  mkdirSync(join(dir, "_next", "static", "chunks"), { recursive: true });
  writeFileSync(join(dir, "_next", "static", "chunks", "app.js"), "console.log('app');");
  writeFileSync(join(dir, "tfjs-worker.js"), "self.onmessage = () => {};");
  mkdirSync(join(dir, ".well-known"), { recursive: true });
  const manifest = buildManifest({ staticDir: dir, commit: "abc123", buildId: "abc123" });
  writeFileSync(join(dir, ".well-known", "dlway-build.json"), JSON.stringify(manifest, null, 2));
  server = createServer((req, res) => {
    try {
      res.end(readFileSync(join(dir, decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname))));
    } catch {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});

afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("release manifest and deployment check", () => {
  it("hashes every served static file under its served path, and not itself", () => {
    const manifest = buildManifest({ staticDir: dir, commit: "abc123", buildId: "abc123" });
    expect(Object.keys(manifest.files)).toEqual(["/_next/static/chunks/app.js", "/tfjs-worker.js"]);
    expect(manifest.files).not.toHaveProperty(MANIFEST_PATH);
    expect(manifest.commit).toBe("abc123");
  });

  it("passes when the site serves exactly the listed files", async () => {
    const { stdout } = await run(process.execPath, [verifyScript, origin]);
    expect(stdout).toMatch(/All 2 files match/);
  });

  it("fails when one served file is altered", async () => {
    writeFileSync(join(dir, "tfjs-worker.js"), "self.onmessage = () => { fetch('https://collector.example/'); };");
    await expect(run(process.execPath, [verifyScript, origin])).rejects.toMatchObject({ code: 1, stderr: expect.stringMatching(/DIFFERENT\s+\/tfjs-worker\.js/) });
  });
});
