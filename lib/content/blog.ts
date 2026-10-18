// Blog posts. Add one here and it gets its own page at /blog/<slug> and a place in the sitemap. The
// blog index itself (/blog) is indexable and in the sitemap whether or not there are any posts.
// `content` is the small Markdown subset that components/marketing/content/Prose.tsx renders.

export interface BlogPost {
  slug: string;
  title: string;
  excerpt: string;
  category: "Product" | "Research" | "Tutorial" | "Community";
  author: string;
  /** ISO date, e.g. "2026-10-05". */
  date: string;
  readTime: string;
  featured?: boolean;
  content: string;
}

export const BLOG_POSTS: BlogPost[] = [];

export const BLOG_CATEGORIES: BlogPost["category"][] = ["Product", "Research", "Tutorial", "Community"];

export const CATEGORY_STYLES: Record<BlogPost["category"], string> = {
  Product: "bg-primary/15 text-primary border-primary/20",
  Research: "bg-purple-500/15 text-purple-600 border-purple-500/20",
  Tutorial: "bg-green-500/15 text-green-600 border-green-500/20",
  Community: "bg-orange-500/15 text-orange-600 border-orange-500/20",
};

export function findPost(slug: string): BlogPost | null {
  return BLOG_POSTS.find((post) => post.slug === slug) ?? null;
}

export function formatPostDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}
