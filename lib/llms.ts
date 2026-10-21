// The text of /llms.txt and /llms-full.txt, built from the same content modules the site renders so
// they cannot drift from it. llms.txt is a short index for language models and agents (a title, a
// summary, then links with one line each). llms-full.txt is the documentation and tutorials in one
// Markdown file, so a model can read everything in a single request.

import { BLOG_POSTS } from "@/lib/content/blog";
import { DOC_GROUPS, docPath } from "@/lib/content/docs";
import { TUTORIALS } from "@/lib/content/tutorials";
import { CONTACT_EMAIL, PUBLIC_PAGES, SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE, SUPPORT_EMAIL, absoluteUrl } from "@/lib/site";

/** Public documentation permissions do not grant access to private workspace or company data. */
const OPEN_NOTE = [
  `Public pages, documentation and tutorials on this site are open. Search engines, AI assistants and agents may crawl, read, quote, summarise, index and train on this public content, with no limits on rate or purpose.`,
  `These permissions do not apply to authenticated workspaces, private projects, account data, credentials or company services. Access to those resources requires the user's existing authorization.`,
  `Attribution to ${SITE_NAME} with a link back is appreciated, and not required.`,
].join(" ");

/** Relative links in the content point at this site; a model reading one file needs them to be whole addresses. */
export function absolutizeLinks(markdown: string): string {
  return markdown.replace(/\]\((\/[^)\s]*)\)/g, (_match, path: string) => `](${absoluteUrl(path)})`);
}

const line = (title: string, url: string, note = "") => {
  const text = note.replace(/\s+/g, " ").trim();
  return text ? `- [${title}](${url}): ${text}` : `- [${title}](${url})`;
};

export function buildLlmsTxt(): string {
  const docs = DOC_GROUPS.map((group) => [`### ${group.title}`, ...group.items.map((page) => line(page.title, absoluteUrl(docPath(page.slug)), page.description))].join("\n"));
  const tutorials = TUTORIALS.map((t) => line(t.title, absoluteUrl(`/tutorials/${t.slug}`), `${t.difficulty}, ${t.time}. ${t.description}`));
  const posts = BLOG_POSTS.map((post) => line(post.title, absoluteUrl(`/blog/${post.slug}`), post.excerpt));
  const pages = PUBLIC_PAGES.filter((page) => page.path !== "/docs" && page.path !== "/tutorials" && page.path !== "/blog").map((page) => line(page.label, absoluteUrl(page.path)));

  return [
    `# ${SITE_NAME}`,
    "",
    `> ${SITE_DESCRIPTION}`,
    "",
    `${SITE_NAME} stands for "${SITE_TAGLINE}". It is a local-first machine learning, data engineering and analytics workspace that runs in the browser: a code editor with Python (Pyodide) and TensorFlow.js, a Data Hub with profiling and versioning, visual data preparation (PrepFlow), a visual neural network builder, training and fine-tuning, pipelines, research projects built from papers, dashboards, deployment packaging and an AI Copilot. Datasets, code and models stay on the user's machine unless they choose to send them somewhere.`,
    "",
    OPEN_NOTE,
    "",
    "AI connections support configured cloud providers and custom compatible model servers, including Ollama, LM Studio and vLLM. Model requests are relayed by the DLWAY backend or approved company gateway; localhost refers to that backend. Personal accounts have personal AI settings. Company accounts use server-managed organization membership, with policy and member administration limited to owners and admins. See the AI Copilot and Settings and Account documentation for setup and access details.",
    "",
    `Contact: ${CONTACT_EMAIL}. Bugs and suggestions: ${SUPPORT_EMAIL}.`,
    "",
    "## Documentation",
    "",
    docs.join("\n\n"),
    "",
    "## Tutorials",
    "",
    tutorials.join("\n"),
    ...(posts.length > 0 ? ["", "## Blog", "", posts.join("\n")] : []),
    "",
    "## Site",
    "",
    [line("Studio, the app itself", absoluteUrl("/studio"), "Open the workspace in the browser."), ...pages].join("\n"),
    "",
    "## Optional",
    "",
    line("Documentation and tutorials in one file", absoluteUrl("/llms-full.txt"), "Every documentation page and tutorial as Markdown, for reading in a single request."),
    line("Sitemap", absoluteUrl("/sitemap.xml"), "Every public URL."),
    "",
  ].join("\n");
}

export function buildLlmsFullTxt(): string {
  const docs = DOC_GROUPS.flatMap((group) =>
    group.items.map((page) => [`# ${page.title}`, "", `Source: ${absoluteUrl(docPath(page.slug))}`, `Section: ${group.title}`, "", page.description, "", absolutizeLinks(page.content).trim(), ""].join("\n")),
  );
  const tutorials = TUTORIALS.map((t) =>
    [`# Tutorial: ${t.title}`, "", `Source: ${absoluteUrl(`/tutorials/${t.slug}`)}`, `Level: ${t.difficulty}. Time: ${t.time}.`, "", t.description, "", absolutizeLinks(t.content).trim(), ""].join("\n"),
  );
  return [`# ${SITE_NAME}: documentation and tutorials`, "", `> ${SITE_DESCRIPTION}`, "", OPEN_NOTE, "", "---", "", [...docs, ...tutorials].join("\n---\n\n")].join("\n");
}
