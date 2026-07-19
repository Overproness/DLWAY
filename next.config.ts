import type { NextConfig } from "next";

// Third-party hosts the app legitimately loads script/worker content from at
// runtime: @monaco-editor/react's default loader and the Pyodide/TFJS Web
// Workers (public/pyodide-worker.js, tfjs-worker.js) pull their runtime from
// jsdelivr via <script>/importScripts, and the sandboxed D3 chart iframe
// (components/studio/dashboard/ChartArea.tsx, srcDoc — inherits this
// document's CSP since srcdoc has no response of its own to carry a header)
// loads d3 from the same CDN.
const JSDELIVR = "https://cdn.jsdelivr.net";

// Baseline CSP for the app itself. Deliberately omits 'unsafe-eval': the
// only code paths that need full eval()/new Function() are the JS/Python
// sandbox Web Workers, which run untrusted user/LLM-authored code by design
// (gated behind an explicit permission prompt — see lib/copilot/tools/fs.ts)
// and are isolated in their own worker realm with no DOM/cookie access.
// Those get their own, separately-scoped CSP below instead of loosening this
// one for every page. 'wasm-unsafe-eval' (a narrower grant than 'unsafe-eval',
// WebAssembly-only) covers Pyodide/TFJS's WASM backends.
const APP_CSP = [
  "default-src 'self'",
  `script-src 'self' 'wasm-unsafe-eval' blob: ${JSDELIVR}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  // Broad on purpose: DataHub/database connectors are a "load data from any
  // API/DB the user points us at" feature, so connect-src can't be scoped to
  // a fixed allowlist without breaking that. The narrower directives above
  // (script-src, object-src, frame-ancestors, base-uri, form-action) carry
  // most of this policy's actual XSS/clickjacking defense.
  "connect-src 'self' https: wss: blob: data:",
  `worker-src 'self' blob: ${JSDELIVR}`,
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// The JS/Python sandbox workers execute arbitrary user/LLM-authored code as
// their core function — they need 'unsafe-eval' for new Function()/eval().
// Scoped to just these worker script responses (a worker's own HTTP response
// headers govern its execution realm) rather than the whole app.
const SANDBOX_WORKER_CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob: ${JSDELIVR}`,
  `connect-src 'self' https: wss: blob:`,
  `worker-src 'self' blob: ${JSDELIVR}`,
  "object-src 'none'",
  "base-uri 'self'",
].join("; ");

const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), interest-cohort=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_BUILD_TIME: new Date().toISOString(),
    NEXT_PUBLIC_GIT_COMMIT: process.env.GIT_COMMIT || "unknown",
    NEXT_PUBLIC_APP_VERSION: process.env.APP_VERSION || "0.0.0",
  },
  turbopack: {
    resolveAlias: {
      // avsc (Avro parsing, used inside a Web Worker) only declares the legacy
      // package.json "browser" field, which Turbopack doesn't follow — point it
      // at the browser build directly so `require('fs')` etc. never get bundled.
      avsc: "avsc/etc/browser/avsc.js",
      // Same issue for mammoth (DOCX parsing): its Node-only unzip/file-reading
      // modules need to be swapped for its own browser-compatible versions.
      "mammoth/lib/unzip.js": "mammoth/browser/unzip.js",
      "mammoth/lib/docx/files.js": "mammoth/browser/docx/files.js",
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [...SECURITY_HEADERS, { key: "Content-Security-Policy", value: APP_CSP }],
      },
      {
        source: "/:worker(pyodide-worker.js|js-sandbox-worker.js|tfjs-worker.js)",
        headers: [{ key: "Content-Security-Policy", value: SANDBOX_WORKER_CSP }],
      },
    ];
  },
};

export default nextConfig;