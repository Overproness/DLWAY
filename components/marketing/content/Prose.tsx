import Link from "next/link";
import type { ReactNode } from "react";
import { CopyButton } from "./CopyButton";

/* Renders the small Markdown subset the docs, tutorials and blog are written in: "## " and "### "
   headings, "- " and "1. " lists, fenced code, and paragraphs with **bold**, `code` and
   [links](/path). A server component, so the article arrives as plain HTML. */

export function slugifyHeading(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/** The "## " headings of an article, for its table of contents. */
export function headingsOf(content: string): string[] {
  const headings: string[] = [];
  let fenced = false;
  for (const line of content.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    else if (!fenced && line.startsWith("## ")) headings.push(line.slice(3).trim());
  }
  return headings;
}

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={index} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={index} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">
          {part.slice(1, -1)}
        </code>
      );
    }
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      const [, label, href] = link;
      const className = "font-medium text-primary underline-offset-4 hover:underline";
      return href.startsWith("/") ? (
        <Link key={index} href={href} className={className}>
          {label}
        </Link>
      ) : (
        <a key={index} href={href} className={className} target="_blank" rel="noopener noreferrer">
          {label}
        </a>
      );
    }
    return part;
  });
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  return (
    <div className="my-6 overflow-hidden rounded-lg border border-border">
      <div className="flex items-center justify-between border-b border-border bg-muted/50 px-4 py-2">
        <span className="font-mono text-xs text-muted-foreground">{language || "code"}</span>
        <CopyButton text={code} />
      </div>
      <pre className="overflow-x-auto p-4 font-mono text-sm leading-relaxed">
        <code>
          {code.split("\n").map((line, index) => (
            <span key={index} className={`block ${line.trim().startsWith("#") || line.trim().startsWith("//") ? "text-muted-foreground" : "text-foreground"}`}>
              {line || " "}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

export function Prose({ content }: { content: string }) {
  const lines = content.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("## ")) {
      const text = line.slice(3).trim();
      blocks.push(
        <h2 key={i} id={slugifyHeading(text)} className="mb-4 mt-10 scroll-mt-24 text-2xl font-bold tracking-tight">
          {text}
        </h2>,
      );
      i++;
    } else if (line.startsWith("### ")) {
      const text = line.slice(4).trim();
      blocks.push(
        <h3 key={i} id={slugifyHeading(text)} className="mb-3 mt-8 scroll-mt-24 text-lg font-semibold">
          {text}
        </h3>,
      );
      i++;
    } else if (line.startsWith("```")) {
      const language = line.slice(3).trim();
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
      i++; // the closing fence
      blocks.push(<CodeBlock key={i} language={language} code={code.join("\n")} />);
    } else if (line.startsWith("- ")) {
      const items: string[] = [];
      while (i < lines.length && lines[i].startsWith("- ")) items.push(lines[i++].slice(2));
      blocks.push(
        <ul key={i} className="mb-6 space-y-2 text-muted-foreground">
          {items.map((item, index) => (
            <li key={index} className="flex items-start gap-2.5">
              <span className="mt-[0.6em] h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
              <span className="leading-relaxed">{inline(item)}</span>
            </li>
          ))}
        </ul>,
      );
    } else if (/^\d+\. /.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\. /.test(lines[i])) items.push(lines[i++].replace(/^\d+\. /, ""));
      blocks.push(
        <ol key={i} className="mb-6 list-decimal space-y-2 pl-5 text-muted-foreground marker:font-medium marker:text-primary">
          {items.map((item, index) => (
            <li key={index} className="pl-1 leading-relaxed">
              {inline(item)}
            </li>
          ))}
        </ol>,
      );
    } else if (line.trim() === "") {
      i++;
    } else {
      blocks.push(
        <p key={i} className="mb-4 leading-relaxed text-muted-foreground">
          {inline(line)}
        </p>,
      );
      i++;
    }
  }
  return <div className="max-w-none">{blocks}</div>;
}
