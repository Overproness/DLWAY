// Minimal YAML-frontmatter parser for `.dlway/commands/*.md` and
// `.dlway/agents/*.md` — deliberately not a full YAML parser, just flat
// `key: value` pairs, which is all these conventions need.

export interface ParsedFrontmatter {
  attrs: Record<string, string>;
  body: string;
}

export function parseFrontmatter(content: string): ParsedFrontmatter {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { attrs: {}, body: content.trim() };

  const attrs: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line
      .slice(idx + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (key) attrs[key] = value;
  }
  return { attrs, body: match[2].trim() };
}
