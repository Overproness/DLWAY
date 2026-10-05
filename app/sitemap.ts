import type { MetadataRoute } from "next";
import { BLOG_POSTS } from "@/lib/content/blog";
import { DOCS_HOME_SLUG, DOC_PAGES, docPath } from "@/lib/content/docs";
import { TUTORIALS } from "@/lib/content/tutorials";
import { PUBLIC_PAGES, absoluteUrl } from "@/lib/site";
import version from "@/public/version.json";

// Every indexable URL: the public pages, then each documentation page, tutorial and blog post.
// Studio and the sign-in pages are private and deliberately absent.
export default function sitemap(): MetadataRoute.Sitemap {
  // The release's build time. A date that changed on every request would tell crawlers nothing.
  const built = new Date(version.buildTime);

  return [
    ...PUBLIC_PAGES
      // The blog index only earns its place once it has a post.
      .filter((page) => page.path !== "/blog" || BLOG_POSTS.length > 0)
      .map((page) => ({
        url: absoluteUrl(page.path),
        lastModified: built,
        changeFrequency: page.changeFrequency,
        priority: page.priority,
      })),
    ...DOC_PAGES.filter((page) => page.slug !== DOCS_HOME_SLUG).map((page) => ({
      url: absoluteUrl(docPath(page.slug)),
      lastModified: built,
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
    ...TUTORIALS.map((tutorial) => ({
      url: absoluteUrl(`/tutorials/${tutorial.slug}`),
      lastModified: built,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
    ...BLOG_POSTS.map((post) => ({
      url: absoluteUrl(`/blog/${post.slug}`),
      lastModified: new Date(`${post.date}T00:00:00Z`),
      changeFrequency: "yearly" as const,
      priority: 0.5,
    })),
  ];
}
