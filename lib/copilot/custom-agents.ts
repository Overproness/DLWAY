import { parseFrontmatter } from "./frontmatter";

export interface CustomAgentPersona {
  name: string;
  description: string;
  /** Empty = no restriction beyond the parent session's own tool availability. */
  tools: string[];
  model?: string;
  systemPrompt: string;
  path: string;
}

const AGENT_PATH_RE = /^\.dlway\/agents\/[^/]+\.md$/;

export function discoverCustomAgents(files: Record<string, string>): CustomAgentPersona[] {
  const personas: CustomAgentPersona[] = [];
  for (const [path, content] of Object.entries(files)) {
    if (!AGENT_PATH_RE.test(path)) continue;
    const { attrs, body } = parseFrontmatter(content);
    const name = attrs.name || path.split("/").pop()!.replace(/\.md$/, "");
    personas.push({
      name,
      description: attrs.description || "",
      tools: attrs.tools
        ? attrs.tools
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [],
      model: attrs.model || undefined,
      systemPrompt: body,
      path,
    });
  }
  return personas;
}

export function findPersona(personas: CustomAgentPersona[], name: string): CustomAgentPersona | undefined {
  return personas.find((p) => p.name === name);
}
