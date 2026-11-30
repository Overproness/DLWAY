import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";
import { duckdbBundleVersion } from "./scripts/duckdb-bundle.mjs";
import { tesseractBundleVersion } from "./scripts/tesseract-bundle.mjs";

const DUCKDB_BUNDLE = duckdbBundleVersion(process.cwd());
const TESSERACT_BUNDLE = tesseractBundleVersion(process.cwd());
// PDF.js's worker, fonts and decoders are served under its version (scripts/postinstall-pdf.mjs).
const PDFJS_VERSION = (JSON.parse(readFileSync(join(process.cwd(), "node_modules/pdfjs-dist/package.json"), "utf8")) as { version: string }).version;

// Content-Security-Policy is generated per-request in middleware.ts instead of
// here, because Next's own RSC-streaming inline scripts need a fresh nonce on
// every response — a static header from next.config can't carry one.
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // FLoC's 'interest-cohort' feature was removed from Chrome; modern browsers
  // log "Unrecognized feature" if it's still listed here.
  // Camera and microphone are allowed for the Studio's own pages (a picture or a clip for a model in Deployment, taken by the Studio and
  // handed to the preview frame), and for no frame inside them. Location stays off.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), serial=(self), usb=(self), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

// Keep local verification bounded when Studio shares a machine with the editor.
// This only changes build-worker concurrency, never application runtime behavior.
const buildCpus = process.env.STUDIO_BUILD_CPUS ? Number(process.env.STUDIO_BUILD_CPUS) : undefined;
if (buildCpus !== undefined && (!Number.isInteger(buildCpus) || buildCpus < 1 || buildCpus > 32)) throw new Error("STUDIO_BUILD_CPUS must be an integer from 1 to 32.");

const nextConfig: NextConfig = {
  ...(buildCpus ? { experimental: { cpus: buildCpus } } : {}),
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
      // The deploy runtime and its preview frame (see proxy.ts for the frame's own policy). Files are public and read cross-origin by the
      // frame, whose origin is opaque, so a module script or a fetch from it needs this header.
      {
        source: "/deploy-runtime/:path*",
        headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
      },
      // The one page of ours that is framed: by the Studio only.
      {
        source: "/deploy-runtime/preview.html",
        headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }],
      },
      // The pinned TensorFlow.js and each runtime build sit under a name that changes with their content.
      {
        source: "/deploy-runtime/vendor/:file",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/deploy-runtime/:version([0-9a-f]{12})/:file",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: `/duckdb/${DUCKDB_BUNDLE}/:file`,
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      // Cached for good like the OCR engine, so that scanned pages can still be read offline once these have been fetched.
      {
        source: `/pdfjs/${PDFJS_VERSION}/:path*`,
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
