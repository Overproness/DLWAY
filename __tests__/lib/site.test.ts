import { describe, it, expect } from "vitest";
import { PRODUCTION_ORIGIN, siteUrl } from "../../lib/site";

describe("siteUrl", () => {
  it("uses the address the deployment was given, without a trailing slash", () => {
    expect(siteUrl({ NEXT_PUBLIC_APP_URL: "https://example.com/" })).toBe("https://example.com");
  });

  it("falls back to the host the platform names", () => {
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "dlway.vercel.app" })).toBe("https://dlway.vercel.app");
  });

  it("never points search engines at localhost from a production build", () => {
    expect(siteUrl({ NODE_ENV: "production" })).toBe(PRODUCTION_ORIGIN);
  });

  it("uses localhost while developing", () => {
    expect(siteUrl({ NODE_ENV: "development" })).toBe("http://localhost:3000");
    expect(siteUrl({})).toBe("http://localhost:3000");
  });
});
