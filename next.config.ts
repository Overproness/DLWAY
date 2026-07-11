import type { NextConfig } from "next";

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
};

export default nextConfig;