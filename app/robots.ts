import type { MetadataRoute } from "next";
import { absoluteUrl, siteUrl } from "@/lib/site";

// Studio and the sign-in pages are deliberately not disallowed here. They answer crawlers with a
// redirect or a noindex tag, and a crawler has to be allowed to fetch a page to see that; a
// disallowed URL that other pages link to can still be listed, just without a description.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/"] }],
    sitemap: absoluteUrl("/sitemap.xml"),
    host: siteUrl(),
  };
}
