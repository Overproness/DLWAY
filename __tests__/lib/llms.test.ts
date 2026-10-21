import { describe, it, expect } from "vitest";
import { absolutizeLinks, buildLlmsFullTxt, buildLlmsTxt } from "../../lib/llms";
import { DOC_PAGES, docPath } from "../../lib/content/docs";
import { TUTORIALS } from "../../lib/content/tutorials";
import robots from "../../app/robots";

describe("llms.txt", () => {
  const text = buildLlmsTxt();

  it("starts with an H1 and a one paragraph summary, as the format asks", () => {
    expect(text.startsWith("# DLWAY\n\n> ")).toBe(true);
    expect(text.split("\n").filter((l) => /^# [^#]/.test(l))).toHaveLength(1);
  });

  it("links every documentation page and tutorial with a whole address", () => {
    for (const page of DOC_PAGES) expect(text).toContain(`](http://localhost:3000${docPath(page.slug)})`);
    for (const t of TUTORIALS) expect(text).toContain(`/tutorials/${t.slug})`);
  });

  it("has no link left without an address and no dangling colon", () => {
    expect(text).not.toMatch(/\]\(\//);
    expect(text).not.toMatch(/: *$/m);
  });

  it("says in words that the site is open to everyone", () => {
    expect(text).toMatch(/crawl, read, quote, summarise, index and train/);
  });

  it("points to the full file and the sitemap", () => {
    expect(text).toContain("/llms-full.txt");
    expect(text).toContain("/sitemap.xml");
  });

  it("explains model connections and scopes crawler permissions to public content", () => {
    for (const output of [text, buildLlmsFullTxt()]) {
      expect(output).toContain("Ollama");
      expect(output).toContain("LM Studio");
      expect(output).toContain("server-managed organization membership");
      expect(output).toContain("These permissions do not apply to authenticated workspaces");
      expect(output).not.toContain("Everything on this site is open");
    }
  });
});

describe("llms-full.txt", () => {
  const text = buildLlmsFullTxt();

  it("holds every documentation page and tutorial", () => {
    for (const page of DOC_PAGES) expect(text).toContain(`# ${page.title}\n`);
    for (const t of TUTORIALS) expect(text).toContain(`# Tutorial: ${t.title}\n`);
  });

  it("turns links inside the content into whole addresses", () => {
    expect(absolutizeLinks("See [the docs](/docs/quick-start) and [a site](https://example.com).")).toBe(
      "See [the docs](http://localhost:3000/docs/quick-start) and [a site](https://example.com).",
    );
    expect(text).not.toMatch(/\]\(\/[a-z]/);
  });
});

describe("robots.txt", () => {
  const out = robots();
  const rules = Array.isArray(out.rules) ? out.rules : [out.rules];

  it("allows everything for every crawler and disallows nothing", () => {
    expect(rules[0]).toMatchObject({ userAgent: "*", allow: "/" });
    for (const rule of rules) {
      expect(rule.allow).toBe("/");
      expect(rule.disallow).toBeUndefined();
      expect(rule.crawlDelay).toBeUndefined();
    }
  });

  it("names the main search and AI crawlers", () => {
    const names = rules.map((r) => r.userAgent);
    for (const bot of ["Googlebot", "Bingbot", "GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended", "CCBot"]) expect(names).toContain(bot);
  });

  it("gives the sitemap", () => {
    expect(out.sitemap).toBe("http://localhost:3000/sitemap.xml");
  });
});
