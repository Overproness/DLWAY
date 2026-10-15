import { Footer } from "@/components/layout/Footer";
import { Navbar } from "@/components/layout/Navbar";
import { JsonLd } from "@/components/marketing/JsonLd";
import { BlogIndex } from "@/components/marketing/blog/BlogIndex";
import { breadcrumbs, pageMetadata } from "@/lib/seo";

// Always indexable, with or without posts: it used to carry `noindex` while the list was empty, which
// Search Console reports as "Excluded by 'noindex' tag" and which keeps the page out until a post exists.
export const metadata = pageMetadata({
  title: "Blog",
  description: "Product updates, research notes and tutorials from the team building DLWAY, the machine learning workspace that runs in your browser.",
  path: "/blog",
});

export default function BlogPage() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <JsonLd data={breadcrumbs([{ name: "Blog", path: "/blog" }])} />
      <Navbar />
      <main className="flex-1 pb-20 pt-24">
        <div className="mx-auto max-w-5xl px-6">
          <header className="mb-10">
            <h1 className="mb-3 font-display text-4xl font-bold tracking-tight">Blog</h1>
            <p className="text-muted-foreground">Updates, research, and tutorials from the DLWAY team.</p>
          </header>
          <BlogIndex />
        </div>
      </main>
      <Footer />
    </div>
  );
}
