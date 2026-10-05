import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Clock, User } from "lucide-react";
import { Footer } from "@/components/layout/Footer";
import { Navbar } from "@/components/layout/Navbar";
import { JsonLd } from "@/components/marketing/JsonLd";
import { Prose } from "@/components/marketing/content/Prose";
import { Badge } from "@/components/ui/badge";
import { CATEGORY_STYLES, findPost, formatPostDate } from "@/lib/content/blog";
import { blogPosting, breadcrumbs, pageMetadata } from "@/lib/seo";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const post = findPost(slug);
  if (!post) return {};
  return pageMetadata({ title: post.title, description: post.excerpt, path: `/blog/${post.slug}`, type: "article", publishedTime: post.date });
}

export default async function BlogPostPage({ params }: Props) {
  const { slug } = await params;
  const post = findPost(slug);
  if (!post) notFound();
  const path = `/blog/${post.slug}`;

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <JsonLd data={blogPosting({ title: post.title, description: post.excerpt, path, author: post.author, datePublished: post.date })} />
      <JsonLd data={breadcrumbs([{ name: "Blog", path: "/blog" }, { name: post.title, path }])} />
      <Navbar />
      <main className="flex-1 pb-20 pt-24">
        <article className="mx-auto max-w-2xl px-6">
          <Link href="/blog" className="mb-8 inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to Blog
          </Link>
          <div className="mb-4 flex items-center gap-3">
            <Badge className={`border text-[10px] ${CATEGORY_STYLES[post.category]}`}>{post.category}</Badge>
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Clock className="h-3 w-3" aria-hidden="true" />
              {post.readTime}
            </span>
            <time dateTime={post.date} className="text-xs text-muted-foreground">
              {formatPostDate(post.date)}
            </time>
          </div>
          <h1 className="mb-4 text-3xl font-bold leading-tight">{post.title}</h1>
          <div className="mb-10 flex items-center gap-2 border-b border-border pb-8">
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/20">
              <User className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            </div>
            <span className="text-sm text-muted-foreground">{post.author}</span>
          </div>
          <Prose content={post.content} />
        </article>
      </main>
      <Footer />
    </div>
  );
}
