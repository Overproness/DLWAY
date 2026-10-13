import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/site";

// As open as a robots.txt can be: every crawler may fetch every URL, nothing is disallowed, and there
// is no crawl delay. Search engines and AI assistants are named one by one as well, so that a
// crawler (or a person reading the file) looking for its own entry finds it saying "allowed".
// The generic entry already covers all of them; naming them changes nothing for a bot that obeys it.
// robots.ts is a route handler that Next builds once and caches, so the file is served as a static
// response and the sitemap address always follows NEXT_PUBLIC_APP_URL.
const NAMED_CRAWLERS = [
  // Search
  "Googlebot",
  "Bingbot",
  "DuckDuckBot",
  "Applebot",
  "YandexBot",
  "Baiduspider",
  // AI assistants, search and training
  "GPTBot",
  "ChatGPT-User",
  "OAI-SearchBot",
  "ClaudeBot",
  "Claude-User",
  "Claude-SearchBot",
  "anthropic-ai",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "Meta-ExternalAgent",
  "Amazonbot",
  "CCBot",
  "Bytespider",
  "cohere-ai",
  "MistralAI-User",
  "DuckAssistBot",
  "YouBot",
  "Diffbot",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/" }, ...NAMED_CRAWLERS.map((userAgent) => ({ userAgent, allow: "/" }))],
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
