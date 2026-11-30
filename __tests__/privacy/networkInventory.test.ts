import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { apiRoutes, check, hostMatches, hostsInSource, normalizeHost, routeCovered, sourceFiles } from "../../scripts/check-network-hosts.mjs";
import { entryForHost, HOST_ENTRIES, REFERENCE_HOSTS, ROUTE_ENTRIES } from "@/lib/privacy/networkInventory";

const root = join(__dirname, "..", "..");
const inventory = JSON.parse(readFileSync(join(root, "lib/privacy/networkInventory.json"), "utf8"));

describe("network inventory check", () => {
  it("normalizes hosts as written in code", () => {
    expect(normalizeHost("{s}.basemaps.cartocdn.com")).toBe("*.basemaps.cartocdn.com");
    expect(normalizeHost("CDN.jsdelivr.net.")).toBe("cdn.jsdelivr.net");
    expect(normalizeHost("localhost")).toBe("localhost");
    expect(normalizeHost("127.0.0.1")).toBe("127.0.0.1");
    expect(normalizeHost("your-site")).toBeNull();
    expect(normalizeHost("${host}")).toBeNull();
  });

  it("matches wildcard and exact hosts", () => {
    expect(hostMatches("*.hf.co", "cdn-lfs.hf.co")).toBe(true);
    expect(hostMatches("*.hf.co", "hf.co.evil.com")).toBe(false);
    expect(hostMatches("api.github.com", "github.com")).toBe(false);
  });

  it("covers routes by prefix or exactly", () => {
    expect(routeCovered("/api/auth/*", "/api/auth/2fa/verify")).toBe(true);
    expect(routeCovered("/api/studio/copilot*", "/api/studio/copilot")).toBe(true);
    expect(routeCovered("/api/analytics", "/api/analytics/extra")).toBe(false);
  });

  it("passes on this repository: every host the source names and every server route is listed", () => {
    const { unlisted, uncovered } = check(inventory, hostsInSource(sourceFiles(root)), apiRoutes(root));
    expect(unlisted).toEqual([]);
    expect(uncovered).toEqual([]);
    // It reads every source file: allow for a busy machine.
  }, 60_000);

  it("fails on a host or a route nobody wrote down", () => {
    const found = new Map([["tracker.example-analytics.io", new Set(["lib/x.ts"])], ["cdn.jsdelivr.net", new Set(["lib/y.ts"])]]);
    const { unlisted, uncovered } = check(inventory, found, ["/api/analytics", "/api/new-thing"]);
    expect(unlisted).toEqual(["tracker.example-analytics.io"]);
    expect(uncovered).toEqual(["/api/new-thing"]);
  });
});

describe("network inventory data", () => {
  it("describes every contacted host completely", () => {
    for (const entry of HOST_ENTRIES) {
      expect(entry.hosts.length).toBeGreaterThan(0);
      for (const field of [entry.feature, entry.sends, entry.stored]) expect(field.trim().length).toBeGreaterThan(5);
      expect(["browser", "server", "both"]).toContain(entry.via);
      expect(["deliberate", "setting", "always"]).toContain(entry.when);
    }
    for (const entry of ROUTE_ENTRIES) expect(entry.route.startsWith("/api/")).toBe(true);
  });

  it("names no host both as contacted and as never fetched", () => {
    const contacted = HOST_ENTRIES.flatMap((e) => e.hosts);
    expect(REFERENCE_HOSTS.filter((h) => contacted.includes(h))).toEqual([]);
  });

  it("finds the entry for a contacted host, and none for an unknown one", () => {
    expect(entryForHost("files.pythonhosted.org")?.feature).toMatch(/Python/);
    expect(entryForHost("a.basemaps.cartocdn.com")?.when).toBe("setting");
    expect(entryForHost("unknown.example.net")).toBeNull();
  });

  it("lists nothing that runs whenever DLWAY is open", () => {
    // Analytics is a route (and has an off switch); no third-party host may be contacted just because a page is open.
    expect(HOST_ENTRIES.filter((e) => e.when === "always")).toEqual([]);
  });
});
