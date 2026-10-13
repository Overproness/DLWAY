import Link from "next/link";
import type { Metadata } from "next";
import { ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { JsonLd } from "@/components/marketing/JsonLd";
import { Prose, headingsOf, slugifyHeading } from "@/components/marketing/content/Prose";
import { DOCS_HOME_SLUG, DOC_GROUPS, docPath, findDoc } from "@/lib/content/docs";
import { breadcrumbs, pageMetadata, techArticle } from "@/lib/seo";
import version from "@/public/version.json";
import { DocsSidebar } from "./DocsSidebar";

export function docMetadata(slug: string): Metadata {
  const found = findDoc(slug);
  if (!found) return {};
  const { page } = found;
  const home = slug === DOCS_HOME_SLUG;
  return pageMetadata({
    title: home ? "Documentation" : `${page.title} · Docs`,
    description: page.description,
    path: docPath(slug),
    type: "article",
    modifiedTime: version.buildTime,
  });
}

/** One documentation page: the page list, the article, and the article's own table of contents. */
export function DocArticle({ slug }: { slug: string }) {
  const found = findDoc(slug);
  if (!found) return null;
  const { page, group, previous, next } = found;
  const toc = headingsOf(page.content);
  const path = docPath(slug);

  return (
    <div className="min-h-screen bg-background">
      <JsonLd data={techArticle({ title: page.title, description: page.description, path, section: group.title, dateModified: version.buildTime })} />
      <JsonLd
        data={breadcrumbs(slug === DOCS_HOME_SLUG ? [{ name: "Docs", path: "/docs" }] : [{ name: "Docs", path: "/docs" }, { name: page.title, path }])}
      />
      <Navbar />
      <div className="flex h-screen pt-16">
        <DocsSidebar activeSlug={slug} />

        <main className="min-h-0 flex-1 overflow-auto">
          <div className="mx-auto max-w-3xl px-6 py-8 sm:px-8">
            {/* Below the width where the page list fits beside the article, it folds into this. */}
            <details className="mb-6 rounded-lg border border-border bg-card lg:hidden">
              <summary className="cursor-pointer px-4 py-3 text-sm font-medium">All documentation pages</summary>
              <nav aria-label="Documentation pages" className="space-y-4 border-t border-border px-4 py-4">
                {DOC_GROUPS.map((docGroup) => (
                  <div key={docGroup.title}>
                    <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{docGroup.title}</p>
                    <ul className="space-y-1">
                      {docGroup.items.map((item) => (
                        <li key={item.slug}>
                          <Link
                            href={docPath(item.slug)}
                            aria-current={item.slug === slug ? "page" : undefined}
                            className={`text-sm ${item.slug === slug ? "font-medium text-primary" : "text-muted-foreground hover:text-foreground"}`}
                          >
                            {item.title}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </nav>
            </details>

            <nav aria-label="Breadcrumb" className="mb-6 flex items-center gap-2 text-sm text-muted-foreground">
              <Link href="/docs" className="hover:text-foreground">
                Docs
              </Link>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{group.title}</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="text-foreground">{page.title}</span>
            </nav>

            <article>
              <p className="mb-8 flex items-center gap-1 text-xs text-muted-foreground">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {page.readTime}
              </p>
              <h1 className="mb-4 font-display text-4xl font-bold tracking-tight">{page.title}</h1>
              <p className="mb-2 text-lg leading-relaxed text-muted-foreground">{page.description}</p>
              <Prose content={page.content} />
            </article>

            <nav aria-label="More documentation" className="mt-16 flex items-center justify-between gap-4 border-t border-border pt-8">
              {previous ? (
                <Link href={docPath(previous.slug)} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" /> {previous.title}
                </Link>
              ) : (
                <span />
              )}
              {next && (
                <Link href={docPath(next.slug)} className="flex items-center gap-2 text-sm text-primary hover:underline">
                  {next.title} <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              )}
            </nav>
          </div>
        </main>

        {toc.length > 0 && (
          <aside aria-label="Page contents" className="hidden w-56 border-l border-border p-6 pt-8 xl:block">
            <h2 className="mb-4 text-xs font-semibold uppercase tracking-wider text-muted-foreground">On This Page</h2>
            <nav aria-label="On this page" className="space-y-2">
              {toc.map((heading) => (
                <a key={heading} href={`#${slugifyHeading(heading)}`} className="block text-sm text-muted-foreground transition-colors hover:text-foreground">
                  {heading}
                </a>
              ))}
            </nav>
          </aside>
        )}
      </div>
    </div>
  );
}
