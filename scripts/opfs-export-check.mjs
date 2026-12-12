// Runs the website's export of a table over the 25,000,000-value ceiling in a real browser, through the real DuckDB-WASM engine, and checks what comes out.
//
//   node scripts/opfs-export-check.mjs                                        8,000,000 rows x 4 columns (40M values once the split column is added), the Chrome or Edge it finds
//   node scripts/opfs-export-check.mjs --rows 19000000                        near the 20,000,000-row ceiling
//   node scripts/opfs-export-check.mjs --browser <exe> [--kind firefox]       another browser (Firefox: -headless; WebKit: the Playwright build's Playwright.exe)
//
// Above the ceiling the engine writes the Parquet file to the browser's origin-private file system instead of its own memory, the file is hashed and streamed from there into the zip
// (or into a project folder, or a script's zip), and the check reads it back: the SHA-256 must be the one the project recorded, the rows and sums must be the table's, and nothing
// may be left in the file system afterwards. The unit tests use a stand-in disk; this is the run with the real one.
//
// The page runs itself on load and posts what it found; the browser is started with just a URL and a profile of its own, so any browser that takes one will do, with no automation
// driver. Needs a browser and esbuild with a binary for this machine (the web repo's node_modules has Windows's, so run it with Windows node on Windows).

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
const rows = Number(argValue("--rows") ?? 8_000_000);
const timeoutMs = Number(argValue("--timeout") ?? 900) * 1000;
const candidates = [
  process.env.QA_CHROMIUM,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);
const browser = argValue("--browser") ?? candidates.find((file) => fs.existsSync(file));
if (!browser) throw new Error("No browser found: give one with --browser <exe>.");
const kind = argValue("--kind") ?? (/firefox/i.test(browser) ? "firefox" : /playwright\.exe$|webkit/i.test(browser) ? "webkit" : "chromium");

const esbuild = createRequire(path.join(root, "package.json"))("esbuild");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-opfs-check-"));
await esbuild.build({
  entryPoints: [path.join(here, "opfs-export-check.entry.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  outfile: path.join(work, "page.js"),
  logLevel: "warning",
  alias: { "@": root },
  define: { "process.env.NEXT_PUBLIC_DUCKDB_BUNDLE": "undefined", "process.env.NODE_ENV": '"production"' },
});

const files = {
  "/": [path.join(work, "index.html"), "text/html"],
  "/page.js": [path.join(work, "page.js"), "text/javascript"],
  "/duckdb/duckdb-eh.wasm": [path.join(root, "public", "duckdb", "duckdb-eh.wasm"), "application/wasm"],
  "/duckdb/duckdb-browser-eh.worker.js": [path.join(root, "public", "duckdb", "duckdb-browser-eh.worker.js"), "text/javascript"],
};
fs.writeFileSync(files["/"][0], '<!doctype html><meta charset="utf-8"><title>opfs export check</title><script type="module" src="/page.js"></script>');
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
const url = `http://127.0.0.1:${server.address().port}/?rows=${rows}`;
const profile = path.join(work, "profile");
fs.mkdirSync(profile);
const flags = kind === "firefox" ? ["-headless", "-no-remote", "-profile", profile, url] : kind === "webkit" ? [url] : ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`, url];

const failures = [];
const expect = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};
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
if (report.error && report.storage?.getDirectory === "undefined") {
  // No origin-private file system (the Windows WebKit build that Playwright ships has none): the export is meant to stop with the old message, and nothing is written.
  const stopped = /more than the 25,000,000 a project file can carry through the page/.test(report.error);
  console.log(`${stopped ? "ok  " : "FAIL"} no file system in this browser: the export stops with the ceiling's message instead of writing a file`);
  process.exit(stopped ? 0 : 1);
}
if (report.error) {
  console.log("FAIL the page stopped:\n" + report.error);
  if (report.storage) console.log("  the page's file system: " + JSON.stringify(report.storage));
  process.exit(1);
}
console.log(JSON.stringify(report));
const p = report.project;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
expect(p.reference?.blob === true, "the project's data file is a disk-backed blob, not bytes in the page");
expect(p.rows * 5 > report.maxCells, `the table is over the ceiling (${p.rows * 5} values > ${report.maxCells})`);
expect(p.opfsDuring === 1 && p.opfsAfter === 0, "one file in the browser's disk while the project is held, none once released");
expect(p.zipEntryHashMatches === true, "the zip entry's SHA-256 is the one the project recorded");
expect(same(p.back.slice(0, 3), p.source), "the Parquet file in the zip has the table's rows and sums");
expect(p.back[3] === 0 && p.manifestRows === p.rows, "every row has a split, and the manifest's row count is the table's");
expect(p.zip.excluded === 0, "nothing was left out of the zip");
if (p.folder) {
  expect(p.folder.hashMatches === true && p.folder.bytes === p.reference.size, "the data file written into a project folder is the engine's, byte for byte");
  expect(p.folder.indexHash === true && p.folder.statusAfter === "same", "the folder's index records its hash, and a second export finds it unchanged");
} else console.log("skip no folder picker in this browser: the folder write is not run");
expect(p.script.files.includes("data.parquet") && p.script.dataHashMatches === true, "the PyTorch script's zip carries the data file from the disk, byte for byte");
expect(p.notebook.leftOut.includes(p.reference.path) && p.notebook.namesData === true && p.notebook.bytes < 5_000_000, "the notebook leaves the data out and names it");
const c = report.code;
expect(c.onDisk === true && same(c.back, c.source), "the script's data file is written to the browser's disk and has the table's rows and sums");
expect(c.opfsAfter === 0, "the disk file is gone once released");
if (failures.length) {
  console.log(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
