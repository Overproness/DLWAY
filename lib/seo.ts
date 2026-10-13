// Builders for page metadata and schema.org structured data. Every public page goes through
// pageMetadata so each one gets its own canonical URL and a complete social card; a canonical
// set once in the root layout would be inherited by every page and point them all at the home page.

import type { Metadata } from "next";
import { CONTACT_EMAIL, SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE, SOCIAL_IMAGE, SOCIAL_PROFILES, absoluteUrl, siteUrl } from "@/lib/site";

interface PageMetadataInput {
  /** Without the site name; the root layout's template appends it. */
  title: string;
  /** Used as written, with nothing appended. For the home page. */
  absoluteTitle?: boolean;
  description: string;
  /** The page's own path, e.g. "/docs/quick-start". */
  path: string;
  type?: "website" | "article";
  /** ISO dates, for articles. */
  publishedTime?: string;
  modifiedTime?: string;
  keywords?: string[];
  /** Keeps the page out of search results (sign-in pages, the app itself). */
  noindex?: boolean;
}

export function pageMetadata({
  title,
  absoluteTitle = false,
  description,
  path,
  type = "website",
  publishedTime,
  modifiedTime,
  keywords,
  noindex = false,
}: PageMetadataInput): Metadata {
  const socialTitle = absoluteTitle ? title : `${title} | ${SITE_NAME}`;
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    ...(keywords ? { keywords } : {}),
    alternates: { canonical: path },
    openGraph: {
      type,
      url: path,
      siteName: SITE_NAME,
      locale: "en_US",
      title: socialTitle,
      description,
      // Named outright: a page that sets its own openGraph object does not inherit the image from the root segment.
      images: [SOCIAL_IMAGE],
      ...(type === "article" && publishedTime ? { publishedTime } : {}),
      ...(type === "article" && modifiedTime ? { modifiedTime } : {}),
    },
    twitter: { card: "summary_large_image", title: socialTitle, description, images: [SOCIAL_IMAGE] },
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
  };
}

/* ─── Structured data ─────────────────────────────────────────────────────── */

const ORGANIZATION_ID = () => `${siteUrl()}/#organization`;
const WEBSITE_ID = () => `${siteUrl()}/#website`;

/** Who publishes the site and what the site is. Rendered once, in the root layout. */
export function siteGraph() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": ORGANIZATION_ID(),
        name: SITE_NAME,
        alternateName: SITE_TAGLINE,
        slogan: SITE_TAGLINE,
        url: siteUrl(),
        logo: absoluteUrl("/icon.svg"),
        email: CONTACT_EMAIL,
        description: SITE_DESCRIPTION,
        // The organisation's profiles elsewhere (lib/site.ts): how a search engine ties them to this site.
        ...(SOCIAL_PROFILES.length > 0 ? { sameAs: SOCIAL_PROFILES.map((profile) => profile.href) } : {}),
      },
      {
        "@type": "WebSite",
        "@id": WEBSITE_ID(),
        url: siteUrl(),
        name: SITE_NAME,
        alternateName: "dlway.org",
        description: SITE_DESCRIPTION,
        inLanguage: "en",
        publisher: { "@id": ORGANIZATION_ID() },
      },
    ],
  };
}

/** The product itself, for the home page. */
export function softwareApplication(features: string[]) {
  return {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    "@id": `${siteUrl()}/#app`,
    name: `${SITE_NAME} Studio`,
    url: absoluteUrl("/studio"),
    description: SITE_DESCRIPTION,
    applicationCategory: "DeveloperApplication",
    applicationSubCategory: "Machine learning workspace",
    operatingSystem: "Any",
    browserRequirements: "A current desktop browser with JavaScript. WebGPU is used when available, with WebGL as the fallback.",
    featureList: features,
    // offers: { "@type": "Offer", price: "0", priceCurrency: "USD", description: "Free to use" }, // Pricing is switched off for now.
    publisher: { "@id": ORGANIZATION_ID() },
    isPartOf: { "@id": WEBSITE_ID() },
  };
}

export function faqPage(items: { question: string; answer: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer },
    })),
  };
}

/** `trail` runs from the section down to the page: [{ name: "Docs", path: "/docs" }, …]. Home is added in front. */
export function breadcrumbs(trail: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [{ name: "Home", path: "/" }, ...trail].map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}

export function techArticle(input: { title: string; description: string; path: string; section?: string; datePublished?: string; dateModified?: string }) {
  return {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: input.title,
    description: input.description,
    url: absoluteUrl(input.path),
    mainEntityOfPage: absoluteUrl(input.path),
    inLanguage: "en",
    ...(input.section ? { articleSection: input.section } : {}),
    ...(input.datePublished ? { datePublished: input.datePublished } : {}),
    ...(input.dateModified ? { dateModified: input.dateModified } : {}),
    author: { "@id": ORGANIZATION_ID() },
    publisher: { "@id": ORGANIZATION_ID() },
    isPartOf: { "@id": WEBSITE_ID() },
  };
}

export function blogPosting(input: { title: string; description: string; path: string; author: string; datePublished: string }) {
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: input.title,
    description: input.description,
    url: absoluteUrl(input.path),
    mainEntityOfPage: absoluteUrl(input.path),
    datePublished: input.datePublished,
    inLanguage: "en",
    author: { "@type": "Organization", name: input.author },
    publisher: { "@id": ORGANIZATION_ID() },
  };
}
