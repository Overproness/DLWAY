import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronRight, Clock } from "lucide-react";
import { Footer } from "@/components/layout/Footer";
import { Navbar } from "@/components/layout/Navbar";
import { JsonLd } from "@/components/marketing/JsonLd";
import { Prose } from "@/components/marketing/content/Prose";
import { Badge } from "@/components/ui/badge";
import { DIFFICULTY_STYLES, TUTORIALS, findTutorial, tutorialDuration } from "@/lib/content/tutorials";
import { breadcrumbs, pageMetadata, techArticle } from "@/lib/seo";
import version from "@/public/version.json";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const tutorial = findTutorial(slug);
  if (!tutorial) return {};
  return pageMetadata({
    // Long titles already say what they are; the suffix would only push them past what a result shows.
    title: tutorial.title.length > 44 ? tutorial.title : `${tutorial.title} · Tutorial`,
    description: tutorial.description,
    path: `/tutorials/${tutorial.slug}`,
    type: "article",
    modifiedTime: version.buildTime,
  });
}

export default async function TutorialPage({ params }: Props) {
  const { slug } = await params;
  const tutorial = findTutorial(slug);
  if (!tutorial) notFound();

  const path = `/tutorials/${tutorial.slug}`;
  // Others in the same category first, then the rest, so every tutorial links on to a few more.
  const more = [
    ...TUTORIALS.filter((other) => other.slug !== tutorial.slug && other.category === tutorial.category),
    ...TUTORIALS.filter((other) => other.slug !== tutorial.slug && other.category !== tutorial.category),
  ].slice(0, 3);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <JsonLd
        data={{
          ...techArticle({ title: tutorial.title, description: tutorial.description, path, section: tutorial.category, dateModified: version.buildTime }),
          proficiencyLevel: tutorial.difficulty,
          ...(tutorialDuration(tutorial) ? { timeRequired: tutorialDuration(tutorial) } : {}),
        }}
      />
      <JsonLd data={breadcrumbs([{ name: "Tutorials", path: "/tutorials" }, { name: tutorial.title, path }])} />
      <Navbar />
      <main className="flex-1 pb-20 pt-28">
        <div className="mx-auto max-w-3xl px-6">
          <Link href="/tutorials" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> All tutorials
          </Link>

          <article>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <span className="text-xs text-muted-foreground">{tutorial.category}</span>
              <Badge className={`border text-[10px] ${DIFFICULTY_STYLES[tutorial.difficulty]}`}>{tutorial.difficulty}</Badge>
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Clock className="h-3 w-3" aria-hidden="true" /> {tutorial.time}
              </span>
            </div>
            <h1 className="mb-4 font-display text-3xl font-bold tracking-tight md:text-4xl">{tutorial.title}</h1>
            <p className="mb-2 text-lg leading-relaxed text-muted-foreground">{tutorial.description}</p>
            <Prose content={tutorial.content} />
          </article>

          <div className="mt-12 rounded-xl border border-border bg-muted/30 p-5">
            <p className="mb-1 text-sm font-medium">Try it in DLWAY</p>
            <p className="mb-4 text-sm text-muted-foreground">Open the Studio and follow along in a real project. There is nothing to install.</p>
            <Link
              href="/studio"
              className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground transition-colors hover:bg-primary/90"
            >
              Open Studio <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          {more.length > 0 && (
            <nav aria-label="More tutorials" className="mt-12 border-t border-border pt-8">
              <h2 className="mb-4 text-sm font-semibold">More tutorials</h2>
              <ul className="space-y-3">
                {more.map((other) => (
                  <li key={other.slug}>
                    <Link href={`/tutorials/${other.slug}`} className="group block">
                      <span className="text-sm font-medium group-hover:text-primary">{other.title}</span>
                      <span className="block text-xs text-muted-foreground">
                        {other.category} · {other.difficulty} · {other.time}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
