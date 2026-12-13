// Where a visit came from, in the groups the admin panel reports: AI assistants, social networks, search engines, email, tagged
// campaigns, other sites and direct visits. Pure, so the browser (which names the referring site), the server (which credits signups,
// downloads and short-link clicks) and the tests all give the same answer. Only host names and campaign words go in: never an address.

export type Channel = "ai" | "social" | "search" | "email" | "campaign" | "referral" | "direct";

export const CHANNEL_LABELS: Record<Channel, string> = {
  ai: "AI assistants",
  social: "Social networks",
  search: "Search engines",
  email: "Email",
  campaign: "Other tagged links",
  referral: "Other sites",
  direct: "Direct or unknown",
};

/** Assistants that link to sites in their answers, by the host of the page the visitor came from. Checked before search engines, so
 *  gemini.google.com is Gemini and not Google search. */
const AI_HOSTS: [RegExp, string][] = [
  [/^(chatgpt\.com|chat\.openai\.com)$/, "chatgpt"],
  [/(^|\.)perplexity\.ai$/, "perplexity"],
  [/^claude\.ai$/, "claude"],
  [/^(gemini|bard)\.google\.com$/, "gemini"],
  [/^copilot\.microsoft\.com$/, "copilot"],
  [/(^|\.)deepseek\.com$/, "deepseek"],
  [/^chat\.mistral\.ai$/, "mistral"],
  [/^(grok\.com|x\.ai)$/, "grok"],
  [/^(www\.)?meta\.ai$/, "meta-ai"],
  [/^(www\.)?you\.com$/, "you"],
  [/^(www\.)?phind\.com$/, "phind"],
  [/^(www\.)?poe\.com$/, "poe"],
];

const SEARCH_HOSTS: [RegExp, string][] = [
  [/(^|\.)google\./, "google"], [/(^|\.)bing\.com$/, "bing"], [/(^|\.)duckduckgo\.com$/, "duckduckgo"], [/(^|\.)yahoo\./, "yahoo"],
  [/(^|\.)baidu\.com$/, "baidu"], [/(^|\.)yandex\./, "yandex"], [/(^|\.)ecosia\.org$/, "ecosia"], [/(^|\.)brave\.com$/, "brave"],
];

const SOCIAL_HOSTS: [RegExp, string][] = [
  [/^(t\.co|twitter\.com|x\.com|mobile\.twitter\.com)$/, "x"],
  [/^(lnkd\.in|(.*\.)?linkedin\.com)$/, "linkedin"],
  [/(^|\.)reddit\.com$|^redd\.it$/, "reddit"],
  [/^news\.ycombinator\.com$/, "hackernews"],
  [/(^|\.)facebook\.com$|^fb\.me$/, "facebook"],
  [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)threads\.(net|com)$/, "threads"],
  [/^bsky\.app$/, "bluesky"],
  [/(^|\.)youtube\.com$|^youtu\.be$/, "youtube"],
  [/(^|\.)tiktok\.com$/, "tiktok"],
  [/(^|\.)discord\.(com|gg)$/, "discord"],
];

/** Campaign sources as people write them in utm_source, mapped to the same names the referrer gives. */
const SOURCE_ALIASES: Record<string, string> = {
  "chatgpt.com": "chatgpt", "chat.openai.com": "chatgpt", openai: "chatgpt", chatgpt: "chatgpt",
  "perplexity.ai": "perplexity", perplexity: "perplexity", "claude.ai": "claude", claude: "claude",
  "gemini.google.com": "gemini", gemini: "gemini", copilot: "copilot", "copilot.microsoft.com": "copilot",
  deepseek: "deepseek", mistral: "mistral", grok: "grok",
  twitter: "x", "x.com": "x", "t.co": "x", x: "x",
  "linkedin.com": "linkedin", linkedin: "linkedin", lnkd: "linkedin",
  "reddit.com": "reddit", reddit: "reddit",
  hn: "hackernews", hackernews: "hackernews", "news.ycombinator.com": "hackernews", ycombinator: "hackernews",
  facebook: "facebook", fb: "facebook", instagram: "instagram", ig: "instagram", youtube: "youtube", yt: "youtube",
  tiktok: "tiktok", threads: "threads", bluesky: "bluesky", discord: "discord",
  google: "google", bing: "bing", duckduckgo: "duckduckgo",
  newsletter: "newsletter", email: "email",
};

const AI_NAMES = new Set(AI_HOSTS.map(([, name]) => name));
const SOCIAL_NAMES = new Set(SOCIAL_HOSTS.map(([, name]) => name));
const SEARCH_NAMES = new Set(SEARCH_HOSTS.map(([, name]) => name));

/** A referring host, grouped for the big sites ("gemini.google.com" is "gemini", every Google domain is "google"); otherwise the host
 *  without "www.". */
export function hostGroup(host: string): string {
  const h = host.toLowerCase().replace(/[^a-z0-9.-]/g, "");
  for (const [pattern, name] of [...AI_HOSTS, ...SOCIAL_HOSTS, ...SEARCH_HOSTS]) if (pattern.test(h)) return name;
  return h.replace(/^www\./, "");
}

/** A utm_source value in the same vocabulary as hostGroup. */
export function sourceGroup(utmSource: string): string {
  const s = utmSource.toLowerCase().replace(/[^a-z0-9._-]/g, "");
  return SOURCE_ALIASES[s] ?? (s.includes(".") ? hostGroup(s) : s);
}

export interface SourceFacts {
  /** The referring site, as hostGroup wrote it. */
  ref?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
}

/** The named source of a visit: the campaign source when the link was tagged, else the referring site, else null (direct). */
export function sourceOf(facts: SourceFacts): string | null {
  if (facts.utmSource) return sourceGroup(facts.utmSource);
  if (facts.ref) return hostGroup(facts.ref);
  return null;
}

/** The channel a visit belongs to. A tagged link wins over the referrer, because the tag says which post it was. */
export function channelOf(facts: SourceFacts): Channel {
  const medium = (facts.utmMedium ?? "").toLowerCase();
  const name = sourceOf(facts);
  if (name && AI_NAMES.has(name)) return "ai";
  if (/^(e-?mail|newsletter)$/.test(medium) || name === "newsletter" || name === "email") return "email";
  if (name && SOCIAL_NAMES.has(name)) return "social";
  if (/^(social|social-media|organic-social|paid-social)$/.test(medium)) return "social";
  if (name && SEARCH_NAMES.has(name) && !facts.utmSource) return "search";
  if (facts.utmSource) return "campaign";
  if (facts.ref) return "referral";
  return "direct";
}

/** Short links for posts: dlway.org/go/<source>[/<campaign>[/<post>]]. Only these sources, so a typo cannot invent a new one. */
export const LINK_SOURCES: Record<string, { source: string; medium: string }> = {
  x: { source: "x", medium: "social" },
  linkedin: { source: "linkedin", medium: "social" },
  reddit: { source: "reddit", medium: "social" },
  hn: { source: "hackernews", medium: "social" },
  hackernews: { source: "hackernews", medium: "social" },
  youtube: { source: "youtube", medium: "social" },
  discord: { source: "discord", medium: "social" },
  github: { source: "github", medium: "referral" },
  producthunt: { source: "producthunt", medium: "referral" },
  email: { source: "email", medium: "email" },
};

/** Where a short link may send people. */
export const LINK_TARGETS: Record<string, string> = { home: "/", download: "/download", studio: "/studio", docs: "/docs" };

export interface ShortLink {
  source: string;
  medium: string;
  campaign: string;
  content?: string;
  /** The path on this site, with the campaign tags in its query. */
  location: string;
}

const word = (value: string | undefined) => (value ?? "").toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 40);

/** Reads /go/<source>/<campaign>/<post>?to=<target>; null when the source is not one of LINK_SOURCES. */
export function parseShortLink(segments: readonly string[], to?: string | null): ShortLink | null {
  const known = LINK_SOURCES[word(segments[0])];
  if (!known) return null;
  const campaign = word(segments[1]) || "launch";
  const content = word(segments[2]) || undefined;
  const path = LINK_TARGETS[word(to ?? "")] ?? "/";
  const query = new URLSearchParams({ utm_source: known.source, utm_medium: known.medium, utm_campaign: campaign, ...(content ? { utm_content: content } : {}) });
  return { ...known, campaign, content, location: `${path}?${query}` };
}
