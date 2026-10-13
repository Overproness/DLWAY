import { Footer } from "@/components/layout/Footer";
import { Navbar } from "@/components/layout/Navbar";
import { JsonLd } from "@/components/marketing/JsonLd";
import { TutorialIndex } from "@/components/marketing/tutorials/TutorialIndex";
import { TUTORIALS } from "@/lib/content/tutorials";
import { breadcrumbs, pageMetadata } from "@/lib/seo";
import { absoluteUrl } from "@/lib/site";

const DESCRIPTION =
  "Step-by-step machine learning tutorials for DLWAY: train a classifier in your browser, build neural networks, and work through computer vision and NLP projects.";

export const metadata = pageMetadata({ title: "Machine Learning Tutorials", description: DESCRIPTION, path: "/tutorials" });

export default function TutorialsPage() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <JsonLd data={breadcrumbs([{ name: "Tutorials", path: "/tutorials" }])} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: "DLWAY tutorials",
          itemListElement: TUTORIALS.map((tutorial, index) => ({
            "@type": "ListItem",
            position: index + 1,
            name: tutorial.title,
            url: absoluteUrl(`/tutorials/${tutorial.slug}`),
          })),
        }}
      />
      <Navbar />
      <main className="flex-1 pb-20 pt-28">
        <div className="mx-auto max-w-6xl px-6">
          <header className="mb-10 max-w-2xl">
            <h1 className="mb-3 font-display text-4xl font-bold tracking-tight">Tutorials</h1>
            <p className="text-muted-foreground">
              Step-by-step guides to building real machine learning projects in DLWAY, from a first classifier trained in your browser to
              fine-tuning language models.
            </p>
          </header>
          <TutorialIndex />
        </div>
      </main>
      <Footer />
    </div>
  );
}
