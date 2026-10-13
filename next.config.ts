import type { NextConfig } from "next";
import { duckdbBundleVersion } from "./scripts/duckdb-bundle.mjs";
import { tesseractBundleVersion } from "./scripts/tesseract-bundle.mjs";

const DUCKDB_BUNDLE = duckdbBundleVersion(process.cwd());
const TESSERACT_BUNDLE = tesseractBundleVersion(process.cwd());

// Content-Security-Policy is generated per-request in middleware.ts instead of
// here, because Next's own RSC-streaming inline scripts need a fresh nonce on
// every response — a static header from next.config can't carry one.
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // FLoC's 'interest-cohort' feature was removed from Chrome; modern browsers
  // log "Unrecognized feature" if it's still listed here.
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const nextConfig: NextConfig = {
  // Source maps for the browser bundles, so an error in production points at the code that wrote it
  // and PageSpeed can read the large scripts. The site is open about how it works, so they are public.
  productionBrowserSourceMaps: true,
  env: {
    NEXT_PUBLIC_BUILD_TIME: new Date().toISOString(),
    NEXT_PUBLIC_GIT_COMMIT: process.env.GIT_COMMIT || "unknown",
    NEXT_PUBLIC_APP_VERSION: process.env.APP_VERSION || "0.0.0",
    NEXT_PUBLIC_DUCKDB_BUNDLE: DUCKDB_BUNDLE,
    NEXT_PUBLIC_TESSERACT_BUNDLE: TESSERACT_BUNDLE,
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
        headers: SECURITY_HEADERS,
      },
      {
        source: `/duckdb/${DUCKDB_BUNDLE}/:file`,
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      ...(TESSERACT_BUNDLE
        ? [
            {
              source: `/tesseract/${TESSERACT_BUNDLE}/:file`,
              headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
            },
          ]
        : []),
    ];
  },
};

export default nextConfig;
