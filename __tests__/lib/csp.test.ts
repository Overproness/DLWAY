import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy, config } from "../../proxy";

// instrumentation-client.ts also starts PostHog; nothing here should reach it.
vi.mock("posthog-js", () => ({ default: { init: vi.fn() } }));

function csp(path = "/") {
  const res = proxy(new NextRequest(`http://localhost:3000${path}`));
  return res.headers.get("content-security-policy") ?? "";
}

describe("page content security policy", () => {
  const directive = (name: string) => csp().split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

  it("trusts scripts by nonce and by the scripts that carry it, not by host", () => {
    const scripts = directive("script-src");
    expect(scripts).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
    expect(scripts).toContain("'strict-dynamic'");
    // A host list can be bypassed through any script the host serves, and strict-dynamic ignores it anyway.
    expect(scripts).not.toMatch(/https?:|\*|'self'|blob:/);
  });

  it("mints a different nonce for every request", () => {
    const nonce = (s: string) => s.match(/'nonce-([^']+)'/)?.[1];
    expect(nonce(csp())).not.toBe(nonce(csp()));
  });

  it("still blocks plugins, base tag changes and framing", () => {
    const all = csp();
    expect(all).toContain("object-src 'none'");
    expect(all).toContain("base-uri 'self'");
    expect(all).toContain("frame-ancestors 'none'");
  });

  it("leaves the crawler files out of the proxy", () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    for (const path of ["/robots.txt", "/sitemap.xml", "/llms.txt", "/llms-full.txt"]) expect(matcher.test(path)).toBe(false);
    for (const path of ["/", "/docs", "/studio"]) expect(matcher.test(path)).toBe(true);
  });
});

describe("zod under a page that forbids eval", () => {
  it("is told not to compile parsers with new Function", async () => {
    const { globalConfig } = await import("zod/v4/core");
    await import("../../instrumentation-client");
    expect(globalConfig.jitless).toBe(true);
  });
});
