// Measures how many bytes DuckDB-WASM really downloads when it queries a remote Parquet file.
//
//   node scripts/remote-range-check.mjs                       local fake object store, both worker variants
//   node scripts/remote-range-check.mjs --url <parquet url>   a real object (a signed S3 / R2 / GCS / Azure / Hugging Face link)
//
// The local run stands in for a bucket that hands out links signed for GET only (the S3 presigned-URL
// behaviour: HEAD is refused) and checks the shipped worker against the original one. A passing run shows
// `count(*)` transferring a few KB instead of the whole file. With --url the same two queries run against
// the real link, which is how in-place reads from buckets and Hugging Face were measured (29 Nov 2026).
//
// Needs Playwright's bundled Chromium (see the browser-QA notes) and playwright-core from D:/dlway-qa-tools.

import http from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { patchDuckDbWorker } from "./duckdb-worker-patch.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const dist = path.join(root, "node_modules", "@duckdb", "duckdb-wasm", "dist");
const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const realUrl = argValue("--url");
const chromeExe = argValue("--chrome") ?? process.env.QA_CHROMIUM ?? path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright", "chromium-1243", "chrome-win64", "chrome.exe");
const playwrightPath = argValue("--playwright") ?? "D:/dlway-qa-tools/node_modules/playwright-core/index.mjs";
const { chromium } = await import(pathToFileURL(playwrightPath).href);

const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
import * as duckdb from "/duckdb-browser.mjs";
const bundle = { mainModule: "/duckdb/duckdb-eh.wasm", mainWorker: "/duckdb/duckdb-browser-eh.worker.js", pthreadWorker: null };
async function open() {
  const worker = new Worker(bundle.mainWorker);
  const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.ERROR), worker);
  await db.instantiate(bundle.mainModule, null);
  return db;
}
window.makeParquet = async (rows) => {
  const db = await open(); const c = await db.connect();
  await c.query("CREATE TABLE t AS SELECT i, random() AS r, repeat(md5(i::varchar), 2) AS s FROM range(" + rows + ") x(i)");
  await c.query("COPY t TO 'out.parquet' (FORMAT PARQUET)");
  const bytes = await db.copyFileToBuffer("out.parquet");
  let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
window.runQueries = async (url) => {
  const db = await open(); const c = await db.connect();
  await db.registerFileURL("remote.parquet", url, duckdb.DuckDBDataProtocol.HTTP, false);
  const out = [];
  for (const sql of ["SELECT count(*) AS n FROM read_parquet('remote.parquet')", "SELECT sum(i) AS s FROM read_parquet('remote.parquet')"]) {
    const t0 = performance.now();
    try { const r = await c.query(sql); out.push({ sql, ok: true, value: String(r.toArray()[0].toJSON ? Object.values(r.toArray()[0].toJSON())[0] : ""), ms: Math.round(performance.now() - t0) }); }
    catch (e) { out.push({ sql, ok: false, error: String(e).slice(0, 200) }); }
  }
  return out;
};
window.ready = true;
</script>`;

function startPageServer(port, workerVariant) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const send = (type, body) => { res.writeHead(200, { "content-type": type }); res.end(body); };
    try {
      if (url.pathname === "/") return send("text/html", PAGE);
      if (url.pathname === "/duckdb-browser.mjs") return send("text/javascript", readFileSync(path.join(dist, "duckdb-browser.mjs")));
      if (url.pathname === "/duckdb/duckdb-eh.wasm") return send("application/wasm", readFileSync(path.join(dist, "duckdb-eh.wasm")));
      if (url.pathname === "/duckdb/duckdb-browser-eh.worker.js") {
        const raw = readFileSync(path.join(dist, "duckdb-browser-eh.worker.js"), "utf8");
        return send("text/javascript", workerVariant === "patched" ? patchDuckDbWorker(raw).source : raw);
      }
    } catch (e) {
      res.writeHead(500); return res.end(String(e));
    }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

// A bucket that signs links for GET only: HEAD is refused, ranged GET answers 206 with Content-Range.
function startStoreServer(port, getParquet, exposeContentRange) {
  const log = [];
  const server = http.createServer((req, res) => {
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
      "access-control-expose-headers": exposeContentRange ? "Content-Length, Content-Range, Accept-Ranges, ETag" : "Content-Length, Accept-Ranges, ETag",
    };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    if (req.method === "POST" && req.url.startsWith("/upload")) {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => { getParquet.value = Buffer.concat(chunks); res.writeHead(200, cors); res.end("ok"); });
      return;
    }
    const data = getParquet.value;
    if (req.method === "HEAD") { log.push({ method: "HEAD", status: 403, bytes: 0 }); res.writeHead(403, cors); return res.end(); }
    if (!data) { res.writeHead(404, cors); return res.end(); }
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    if (m) {
      const start = Number(m[1]);
      const end = Math.min(m[2] === "" ? data.length - 1 : Number(m[2]), data.length - 1);
      const body = data.subarray(start, end + 1);
      log.push({ method: "GET", range: req.headers.range, status: 206, bytes: body.length });
      res.writeHead(206, { ...cors, "content-type": "application/octet-stream", "content-range": `bytes ${start}-${end}/${data.length}`, "content-length": body.length, "accept-ranges": "bytes" });
      return res.end(body);
    }
    log.push({ method: "GET", range: null, status: 200, bytes: data.length });
    res.writeHead(200, { ...cors, "content-length": data.length, "accept-ranges": "bytes" });
    res.end(data);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, log })));
}

async function measure(browser, pageUrl, dataUrl, label, log) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log("  [page error]", String(e).slice(0, 200)));
  page.on("console", (m) => m.type() === "error" && console.log("  [console]", m.text().slice(0, 200)));
  const requests = [];
  if (realUrl) page.on("response", async (r) => { if (r.url().startsWith(dataUrl.split("?")[0].slice(0, 30))) requests.push({ status: r.status(), method: r.request().method(), range: r.request().headers().range ?? null, length: Number(r.headers()["content-length"] ?? 0) }); });
  await page.goto(pageUrl);
  await page.waitForFunction(() => window.ready === true, null, { timeout: 60000 });
  const before = log ? log.length : 0;
  const results = await page.evaluate((u) => window.runQueries(u), dataUrl);
  const served = log ? log.slice(before) : requests;
  const bytes = served.reduce((s, r) => s + (r.bytes ?? r.length ?? 0), 0);
  console.log(`\n== ${label}`);
  for (const r of results) console.log(r.ok ? `  ok   ${r.sql}  -> ${r.value}  (${r.ms} ms)` : `  FAIL ${r.sql}  -> ${r.error}`);
  console.log(`  requests: ${served.length}, body bytes: ${bytes.toLocaleString()}`);
  for (const r of served.slice(0, 8)) console.log("   ", JSON.stringify(r));
  await context.close();
  return bytes;
}

const browser = await chromium.launch({ executablePath: chromeExe, headless: true, args: ["--no-sandbox"] });
let exit = 0;
try {
  if (realUrl) {
    const pageServer = await startPageServer(4101, "patched");
    await measure(browser, "http://127.0.0.1:4101/", realUrl, "patched worker, real link", null);
    pageServer.close();
  } else {
    const holder = { value: null };
    const { server: store, log } = await startStoreServer(4102, holder, true);
    const origin = "http://127.0.0.1:4102";
    // 1. Build a Parquet file in DuckDB and park it in the fake store.
    const seedServer = await startPageServer(4101, "patched");
    const seedPage = await (await browser.newContext()).newPage();
    seedPage.on("pageerror", (e) => console.log("  [page error]", String(e).slice(0, 300)));
    seedPage.on("console", (m) => m.type() === "error" && console.log("  [console]", m.text().slice(0, 300)));
    await seedPage.goto("http://127.0.0.1:4101/");
    await seedPage.waitForFunction(() => window.ready === true, null, { timeout: 60000 });
    const b64 = await seedPage.evaluate(() => window.makeParquet(1500000));
    holder.value = Buffer.from(b64, "base64");
    console.log(`fake object: ${(holder.value.length / 1048576).toFixed(1)} MB Parquet, HEAD refused (signed for GET only)`);
    seedServer.close();
    // 2. Query it with the original and the patched worker.
    const sizes = {};
    for (const variant of ["original", "patched"]) {
      const pageServer = await startPageServer(4101, variant);
      sizes[variant] = await measure(browser, "http://127.0.0.1:4101/", `${origin}/data.parquet?sig=get-only`, `${variant} worker`, log);
      pageServer.close();
    }
    // 3. The same with Content-Range NOT exposed by CORS: the fix can't see the size, so it must still be correct (just not efficient).
    const { server: store2, log: log2 } = await startStoreServer(4103, holder, false);
    const pageServer = await startPageServer(4101, "patched");
    const hidden = await measure(browser, "http://127.0.0.1:4101/", "http://127.0.0.1:4103/data.parquet?sig=get-only", "patched worker, Content-Range hidden by CORS", log2);
    pageServer.close();
    store2.close();
    store.close();
    const total = holder.value.length;
    console.log(`\nsummary: file ${total.toLocaleString()} B | original ${sizes.original.toLocaleString()} B | patched ${sizes.patched.toLocaleString()} B | patched, header hidden ${hidden.toLocaleString()} B`);
    if (!(sizes.patched < total * 0.1)) { console.log("FAIL: the patched worker still transfers more than 10% of the file"); exit = 1; }
    else console.log("PASS: patched worker reads only the byte ranges it needs");
  }
} finally {
  await browser.close();
  setTimeout(() => process.exit(exit), 100);
}
