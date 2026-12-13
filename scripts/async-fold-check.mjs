// Runs the steps that wait on something the page has (Custom Code, the thirteen picture steps, Automated Schema Discovery: foldReport.ts `async`, foldSchema.ts) in a real browser, through the
// real DuckDB-WASM engine, the browser's own canvas and private file system, and the real sandbox workers.
//
//   node scripts/async-fold-check.mjs                              the Chrome or Edge it finds
//   node scripts/async-fold-check.mjs --browser <exe>              another Chromium (or --kind firefox: -headless)
//   node scripts/async-fold-check.mjs --no-python                  without Pyodide (it is fetched from its CDN: the machine needs the internet for that one check)
//   node scripts/async-fold-check.mjs --model                      also Sentence Embedding with the real language model (the page bundles @huggingface/transformers and downloads MiniLM, about 25 MB)
//   node scripts/async-fold-check.mjs --big                        also a result of 30,000,000 values written into the engine (about 250 MB of memory, 20 to 60 seconds)
//
// Every step is folded (what the Data Hub and PrepFlow do in the engine) and run in memory from the same table; the table, the notes, what the step learned and every picture it stored (a hash of
// the file in the browser's disk) must be the same. The unit tests stand a Node canvas, a Map for the disk and a fake Worker in for these; this is the run with the real ones. Sentence
// Embedding is checked only with --model (the download); the test run uses a small deterministic stand-in for it.
//
// The page runs itself on load and posts what it found; the browser is started with just a URL and a profile of its own, so any browser that takes one will do, with no automation driver. Needs
// a browser and esbuild with a binary for this machine (the web repo's node_modules has Windows's, so run it with Windows node on Windows).

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const python = !args.includes("--no-python");
const model = args.includes("--model");
const big = args.includes("--big");
const timeoutMs = Number(argValue("--timeout") ?? 600) * 1000;
const candidates = [
  process.env.QA_CHROMIUM,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);
const browser = argValue("--browser") ?? candidates.find((file) => fs.existsSync(file));
if (!browser) throw new Error("No browser found: give one with --browser <exe>.");
const kind = argValue("--kind") ?? (/firefox/i.test(browser) ? "firefox" : "chromium");

const esbuild = createRequire(path.join(root, "package.json"))("esbuild");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-async-fold-check-"));
// the Avro reader (a data source the steps never touch) is written for Node: an empty module stands in for it
fs.writeFileSync(path.join(work, "empty.js"), "export default {};");
await esbuild.build({
  entryPoints: [path.join(here, "async-fold-check.entry.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  outfile: path.join(work, "page.js"),
  logLevel: "warning",
  alias: { "@": root, avsc: path.join(work, "empty.js") },
  // the language model's package is loaded when Sentence Embedding runs, which the page does only with --model
  external: model ? [] : ["@huggingface/transformers"],
  banner: { js: "globalThis.process ??= { env: {} };" },
  define: { "process.env.NEXT_PUBLIC_DUCKDB_BUNDLE": "undefined", "process.env.NODE_ENV": '"production"' },
});

const files = {
  "/": [path.join(work, "index.html"), "text/html"],
  "/page.js": [path.join(work, "page.js"), "text/javascript"],
  "/duckdb/duckdb-eh.wasm": [path.join(root, "public", "duckdb", "duckdb-eh.wasm"), "application/wasm"],
  "/duckdb/duckdb-browser-eh.worker.js": [path.join(root, "public", "duckdb", "duckdb-browser-eh.worker.js"), "text/javascript"],
  "/js-sandbox-worker.js": [path.join(root, "public", "js-sandbox-worker.js"), "text/javascript"],
  "/pyodide-worker.js": [path.join(root, "public", "pyodide-worker.js"), "text/javascript"],
};
fs.writeFileSync(files["/"][0], '<!doctype html><meta charset="utf-8"><title>async fold check</title><script type="module" src="/page.js"></script>');
let deliver;
const delivered = new Promise((resolve) => (deliver = resolve));
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  if (req.method === "POST" && url === "/report") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      res.writeHead(204).end();
      deliver(JSON.parse(body));
    });
    return;
  }
  if (url === "/step") {
    console.log(`  page: ${decodeURIComponent(req.url.split("?")[1] ?? "")}`);
    return void res.writeHead(204).end();
  }
  const hit = files[url];
  if (!hit || !fs.existsSync(hit[0])) return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": hit[1], "cache-control": "no-store" });
  fs.createReadStream(hit[0]).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/?python=${python ? 1 : 0}&model=${model ? 1 : 0}&big=${big ? 1 : 0}`;
const profile = path.join(work, "profile");
fs.mkdirSync(profile);
const flags = kind === "firefox" ? ["-headless", "-no-remote", "-profile", profile, url] : ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`, url];

const child = spawn(browser, flags, { stdio: "ignore", detached: process.platform !== "win32" });
child.on("error", (error) => console.log("could not start the browser:", String(error)));
let report;
try {
  report = await Promise.race([delivered, new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs))]);
} finally {
  if (child.pid) {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else
      try {
        process.kill(-child.pid);
      } catch {
        /* already gone */
      }
  }
  server.close();
  // a browser holds its profile for a moment after it is killed
  for (let i = 0; i < 10; i++) {
    try {
      fs.rmSync(work, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

if (!report) {
  console.log(`FAIL the page did not report within ${timeoutMs / 1000} s (${kind}: ${browser})`);
  process.exit(1);
}
console.log(`${kind}: ${report.agent}`);
console.log(`OffscreenCanvas: ${report.offscreenCanvas}, OPFS: ${report.opfs}, engine up in ${report.engineMs} ms`);
let failed = 0;
for (const c of report.checks ?? []) {
  console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name} (${c.ms} ms)${c.detail ? ` - ${c.detail}` : ""}`);
  if (!c.ok) failed++;
}
if (report.error) {
  console.log("FAIL the page stopped:\n" + report.error);
  failed++;
}
if (report.timing300) console.log("300 pictures: " + JSON.stringify(report.timing300));
console.log(failed ? `\n${failed} check(s) failed` : `\nall ${(report.checks ?? []).length} checks passed`);
process.exit(failed ? 1 : 0);
