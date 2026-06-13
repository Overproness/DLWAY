import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_BUILD_TIME: new Date().toISOString(),
    NEXT_PUBLIC_GIT_COMMIT: process.env.GIT_COMMIT || "unknown",
    NEXT_PUBLIC_APP_VERSION: process.env.APP_VERSION || "0.0.0",
  },
};

export default nextConfig;