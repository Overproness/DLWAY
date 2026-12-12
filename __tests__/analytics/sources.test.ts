import { describe, expect, it } from "vitest";
import { channelOf, hostGroup, parseShortLink, sourceGroup, sourceOf } from "../../lib/analytics/sources";
import { parseSourceCookie } from "../../lib/analytics/accounts";
import { referrerGroup } from "../../lib/analytics/browser";
import { aiAssistantRows, channelRows, signupChannels, signupSources } from "../../lib/analytics/reports/compute";
import { downloadSourceCount, linkClickCount } from "../../lib/downloads/record";
import type { SessionDoc } from "../../lib/analytics/models";

const session = (visitorKey: string, extra: Partial<SessionDoc>): SessionDoc =>
  ({ sessionKey: visitorKey + "-s", visitorKey, day: "2026-12-12", firstAt: new Date(), lastAt: new Date(), signedIn: 0, events: 1, views: 1, ...extra }) as SessionDoc;

describe("hostGroup", () => {
  it("names AI assistants before search engines", () => {
    expect(hostGroup("gemini.google.com")).toBe("gemini");
    expect(hostGroup("www.google.com")).toBe("google");
    expect(hostGroup("chatgpt.com")).toBe("chatgpt");
    expect(hostGroup("chat.openai.com")).toBe("chatgpt");
    expect(hostGroup("www.perplexity.ai")).toBe("perplexity");
    expect(hostGroup("claude.ai")).toBe("claude");
    expect(hostGroup("copilot.microsoft.com")).toBe("copilot");
  });
  it("groups the social networks posts are made on", () => {
    expect(hostGroup("t.co")).toBe("x");
    expect(hostGroup("x.com")).toBe("x");
    expect(hostGroup("lnkd.in")).toBe("linkedin");
    expect(hostGroup("www.linkedin.com")).toBe("linkedin");
    expect(hostGroup("old.reddit.com")).toBe("reddit");
    expect(hostGroup("out.reddit.com")).toBe("reddit");
    expect(hostGroup("news.ycombinator.com")).toBe("hackernews");
  });
  it("keeps any other site as its host without www", () => {
    expect(hostGroup("www.example.org")).toBe("example.org");
  });
  it("is what the browser reports as the referrer", () => {
    expect(referrerGroup("https://chatgpt.com/c/abc", "dlway.org")).toBe("chatgpt");
    expect(referrerGroup("https://news.ycombinator.com/item?id=1", "dlway.org")).toBe("hackernews");
    expect(referrerGroup("https://dlway.org/docs", "dlway.org")).toBeNull();
  });
});

describe("channelOf", () => {
  it("credits a tagged link over the referrer", () => {
    expect(channelOf({ ref: "google", utmSource: "reddit", utmMedium: "social" })).toBe("social");
    expect(sourceOf({ ref: "google", utmSource: "reddit" })).toBe("reddit");
  });
  it("knows the utm_source AI assistants add to their links", () => {
    expect(sourceGroup("chatgpt.com")).toBe("chatgpt");
    expect(channelOf({ utmSource: "chatgpt.com" })).toBe("ai");
    expect(channelOf({ ref: "perplexity" })).toBe("ai");
  });
  it("sorts the rest", () => {
    expect(channelOf({ ref: "google" })).toBe("search");
    expect(channelOf({ ref: "hackernews" })).toBe("social");
    expect(channelOf({ utmSource: "newsletter", utmMedium: "email" })).toBe("email");
    expect(channelOf({ utmSource: "spring-sale" })).toBe("campaign");
    expect(channelOf({ ref: "example.org" })).toBe("referral");
    expect(channelOf({})).toBe("direct");
  });
});

describe("parseShortLink", () => {
  it("turns /go/<source>/<campaign>/<post> into tagged addresses", () => {
    expect(parseShortLink(["reddit", "launch", "r-python"])).toEqual({
      source: "reddit", medium: "social", campaign: "launch", content: "r-python",
      location: "/?utm_source=reddit&utm_medium=social&utm_campaign=launch&utm_content=r-python",
    });
    expect(parseShortLink(["hn"], "download")?.location).toBe("/download?utm_source=hackernews&utm_medium=social&utm_campaign=launch");
  });
  it("only knows its own sources and targets", () => {
    expect(parseShortLink(["evil.example"])).toBeNull();
    expect(parseShortLink(["x", "launch"], "https://evil.example")?.location).toBe("/?utm_source=x&utm_medium=social&utm_campaign=launch");
    expect(parseShortLink(["x", "<script>", "a b"])?.location).toBe("/?utm_source=x&utm_medium=social&utm_campaign=script&utm_content=ab");
  });
});

describe("source cookie", () => {
  it("reads all five fields, and the older two-field form", () => {
    expect(parseSourceCookie("reddit|reddit|social|launch|r-python")).toEqual({ ref: "reddit", utmSource: "reddit", utmMedium: "social", utmCampaign: "launch", utmContent: "r-python" });
    expect(parseSourceCookie("google|newsletter")).toEqual({ ref: "google", utmSource: "newsletter" });
  });
});

describe("counts", () => {
  it("credits a download to its channel and source", () => {
    expect(downloadSourceCount({ id: "windows", source: { ref: "chatgpt" } })).toEqual({ name: "app_download_source", module: "ai", a: "chatgpt", b: "windows" });
    expect(downloadSourceCount({ id: "deb", source: {} })).toEqual({ name: "app_download_source", module: "direct", a: "direct", b: "deb" });
  });
  it("counts a short-link click by source, campaign and post", () => {
    expect(linkClickCount({ source: "x", campaign: "launch" })).toEqual({ name: "link_click", module: "x", a: "launch", b: "-" });
  });
});

describe("reports", () => {
  it("groups visits by channel and lists the AI assistants", () => {
    const rows = [
      session("a", { ref: "chatgpt" }),
      session("b", { utmSource: "chatgpt.com" }),
      session("c", { ref: "perplexity" }),
      session("d", { utmSource: "reddit", utmMedium: "social", utmCampaign: "launch" }),
      session("e", {}),
    ];
    expect(channelRows(rows)).toEqual([
      { key: "AI assistants", visits: 3, visitors: 3 },
      { key: "Direct or unknown", visits: 1, visitors: 1 },
      { key: "Social networks", visits: 1, visitors: 1 },
    ]);
    expect(aiAssistantRows(rows)).toEqual([
      { key: "chatgpt", visits: 2, visitors: 2 },
      { key: "perplexity", visits: 1, visitors: 1 },
    ]);
  });
  it("shows which post a signup came from, and signups by channel", () => {
    const signups = [{ ref: "reddit", utmSource: "reddit", utmCampaign: "launch", utmContent: "r-python" }, { ref: "claude" }];
    expect(signupSources(signups, 3)).toEqual([
      { key: "campaign: reddit / launch / r-python", count: 1 },
      { key: "claude", count: 1 },
      { key: "not recorded", count: 1 },
    ]);
    expect(signupChannels(signups, 3)).toEqual([
      { key: "Social networks", count: 1 },
      { key: "AI assistants", count: 1 },
      { key: "not recorded", count: 1 },
    ]);
  });
});
