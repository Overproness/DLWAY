"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Clock, PenLine, User } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BLOG_CATEGORIES, BLOG_POSTS, CATEGORY_STYLES, formatPostDate } from "@/lib/content/blog";

/** The post list with its category filter. Every card links to the post's own page. */
export function BlogIndex() {
  const [category, setCategory] = useState("All");

  const featured = BLOG_POSTS.find((post) => post.featured);
  const shown = BLOG_POSTS.filter((post) => (category === "All" || post.category === category) && !post.featured);

  return (
    <>
      {featured && category === "All" && (
        <Link
          href={`/blog/${featured.slug}`}
          className="group mb-10 block rounded-2xl border border-border p-7 transition-all hover:border-primary/50 hover:bg-primary/5"
        >
          <Badge className={`mb-4 border text-[10px] ${CATEGORY_STYLES[featured.category]}`}>{featured.category}</Badge>
          <h2 className="mb-3 text-2xl font-bold leading-tight transition-colors group-hover:text-primary">{featured.title}</h2>
          <p className="mb-5 text-sm leading-relaxed text-muted-foreground">{featured.excerpt}</p>
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <User className="h-3 w-3" aria-hidden="true" />
              {featured.author}
            </span>
            <time dateTime={featured.date}>{formatPostDate(featured.date)}</time>
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3" aria-hidden="true" />
              {featured.readTime}
            </span>
          </div>
        </Link>
      )}

      {/* Only once there is something to filter. */}
      {BLOG_POSTS.length > 0 && (
        <div className="mb-8 flex flex-wrap items-center gap-2" role="group" aria-label="Filter by category">
          {["All", ...BLOG_CATEGORIES].map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={category === name}
              onClick={() => setCategory(name)}
              className={`rounded-full border px-4 py-1.5 text-xs font-medium transition-colors ${
                category === name
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground"
              }`}
            >
              {name}
            </button>
          ))}
        </div>
      )}

      {shown.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-20 text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <PenLine className="h-5 w-5 text-primary" aria-hidden="true" />
          </div>
          <h2 className="mb-2 font-semibold">We&apos;re still writing</h2>
          <p className="mb-6 max-w-sm text-sm text-muted-foreground">
            The first posts are on the way. In the meantime, the Docs and Tutorials cover everything you need to get building.
          </p>
          <div className="flex items-center gap-3">
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link href="/tutorials">
                Browse tutorials <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link href="/docs">Read the docs</Link>
            </Button>
          </div>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {shown.map((post) => (
            <li key={post.slug}>
              <Link
                href={`/blog/${post.slug}`}
                className="group block h-full rounded-xl border border-border p-5 transition-all hover:border-primary/50 hover:bg-primary/5"
              >
                <Badge className={`mb-3 border text-[10px] ${CATEGORY_STYLES[post.category]}`}>{post.category}</Badge>
                <h2 className="mb-2 text-sm font-semibold leading-snug transition-colors group-hover:text-primary">{post.title}</h2>
                <p className="mb-4 line-clamp-3 text-xs leading-relaxed text-muted-foreground">{post.excerpt}</p>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <time dateTime={post.date}>{formatPostDate(post.date)}</time>
                  <span className="flex items-center gap-1">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    {post.readTime}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
