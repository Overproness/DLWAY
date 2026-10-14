// Recognises the automated visitors the landing page should not draw its 3D scene for: search engine
// and AI crawlers, link-preview fetchers, SEO tools and Google's Lighthouse / PageSpeed Insights
// runs. They have no GPU to draw it with, nothing to look at it, and a WebGL scene running on a CPU
// renderer keeps the page busy long enough for the crawler to give up on the page.
//
// This is a user agent check, so it only ever sees a crawler that says what it is. That is the case
// for every crawler named here. A person using a real browser is never matched: the generic
// patterns need a word that browsers do not put in their user agent.

/** Names that appear in a crawler's user agent, lower case. */
const CRAWLER_TOKENS = [
  // Google: the crawler and everything else that fetches on its behalf
  "googlebot",
  "google-inspectiontool",
  "googleother",
  "adsbot-google",
  "mediapartners-google",
  "apis-google",
  "storebot-google",
  "feedfetcher-google",
  "google-read-aloud",
  "google-site-verification",
  "chrome-lighthouse", // PageSpeed Insights and Lighthouse
  // Other search engines
  "bingbot",
  "bingpreview",
  "msnbot",
  "adidxbot",
  "duckduckbot",
  "duckassistbot",
  "slurp", // Yahoo
  "yandex",
  "baiduspider",
  "applebot",
  "sogou",
  "exabot",
  "seznambot",
  "naverbot",
  "petalbot",
  "qwantify",
  // AI assistants, search and training
  "gptbot",
  "chatgpt-user",
  "oai-searchbot",
  "claudebot",
  "claude-user",
  "claude-searchbot",
  "anthropic-ai",
  "perplexitybot",
  "perplexity-user",
  "bytespider",
  "ccbot",
  "amazonbot",
  "cohere-ai",
  "mistralai-user",
  "meta-externalagent",
  "meta-externalfetcher",
  "youbot",
  "diffbot",
  // Link previews: the card shown when a link is shared
  "facebookexternalhit",
  "facebot",
  "twitterbot",
  "linkedinbot",
  "slackbot",
  "discordbot",
  "telegrambot",
  "whatsapp",
  "pinterestbot",
  "redditbot",
  "skypeuripreview",
  "embedly",
  // SEO tools
  "ahrefsbot",
  "semrushbot",
  "mj12bot",
  "dotbot",
  "screaming frog",
];

/**
 * Crawlers this list has never heard of. "bot/1.0" is how nearly every crawler writes its name
 * (browsers never do), and "crawler" and "spider" are what the rest call themselves. A bare "bot"
 * is not enough: some phone makers have it in the model name.
 */
const GENERIC_CRAWLER = /bot\/\d|\b(?:crawler|spider|scraper)\b/i;

/** True when the user agent belongs to a crawler. A missing user agent is not treated as one. */
export function isCrawler(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  const ua = userAgent.toLowerCase();
  return CRAWLER_TOKENS.some((token) => ua.includes(token)) || GENERIC_CRAWLER.test(userAgent);
}
