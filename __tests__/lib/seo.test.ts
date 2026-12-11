import { describe, it, expect } from "vitest";
import type { Metadata } from "next";
import { BLOG_POSTS } from "../../lib/content/blog";
import { DOC_PAGES } from "../../lib/content/docs";
import { LANDING_FAQ, LANDING_MODULES } from "../../lib/content/landing";
import { TUTORIALS } from "../../lib/content/tutorials";
import { faqPage, pageMetadata, siteGraph, softwareApplication } from "../../lib/seo";
import { PUBLIC_PAGES, SITE_DESCRIPTION, SITE_KEYWORDS, SITE_NAME, SITE_TAGLINE, SITE_TITLE, SOCIAL_IMAGE, SOCIAL_PROFILES, absoluteUrl } from "../../lib/site";
import sitemap from "../../app/sitemap";
import { metadata as homeMetadata } from "../../app/page";
import { metadata as docsMetadata } from "../../app/docs/page";
import { metadata as tutorialsMetadata } from "../../app/tutorials/page";
import { metadata as aboutMetadata } from "../../app/about/layout";
import { metadata as blogMetadata } from "../../app/blog/page";
import { metadata as contactMetadata } from "../../app/contact/layout";
import { metadata as feedbackMetadata } from "../../app/feedback/page";
import { metadata as privacyMetadata } from "../../app/privacy/layout";
import { metadata as downloadMetadata } from "../../app/download/page";
import { metadata as loginMetadata } from "../../app/login/layout";
import { metadata as signupMetadata } from "../../app/signup/layout";
import { metadata as forgotMetadata } from "../../app/forgot-password/layout";

// A Greek capital lambda is not an A to a search engine, so a page that spells the name with one is
// about a different word. The name is DLWAY wherever it is written.
const LAMBDA = "Λ";

describe("the name", () => {
  it("is spelled DLWAY", () => {
    expect(SITE_NAME).toBe("DLWAY");
  });

  it("never uses a Greek lambda in what the site says about itself", () => {
    const said = JSON.stringify([
      SITE_NAME,
      SITE_TAGLINE,
      SITE_TITLE,
      SITE_DESCRIPTION,
      SITE_KEYWORDS,
      SOCIAL_IMAGE,
      PUBLIC_PAGES,
      siteGraph(),
      softwareApplication(LANDING_MODULES.map((module) => module.summary)),
      faqPage(LANDING_FAQ),
    ]);
    expect(said).not.toContain(LAMBDA);
  });

  it("never uses a Greek lambda in the documentation, the tutorials or the landing page's copy", () => {
    expect(JSON.stringify(DOC_PAGES)).not.toContain(LAMBDA);
    expect(JSON.stringify(TUTORIALS)).not.toContain(LAMBDA);
    expect(JSON.stringify([LANDING_MODULES, LANDING_FAQ])).not.toContain(LAMBDA);
  });
});

describe("the organisation in the structured data", () => {
  const organization = () => (siteGraph()["@graph"] as Record<string, unknown>[]).find((node) => node["@type"] === "Organization")!;

  it("is named DLWAY and has no second name that is a different spelling", () => {
    expect(organization().name).toBe("DLWAY");
    expect(organization().alternateName).toBe(SITE_TAGLINE);
  });

  it("lists its profiles elsewhere as sameAs once there are some", () => {
    expect(organization().sameAs).toBeUndefined();
    SOCIAL_PROFILES.push({ label: "GitHub", href: "https://github.com/example-org" }, { label: "LinkedIn", href: "https://www.linkedin.com/company/example" });
    try {
      expect(organization().sameAs).toEqual(["https://github.com/example-org", "https://www.linkedin.com/company/example"]);
    } finally {
      SOCIAL_PROFILES.length = 0;
    }
  });
});

describe("pages that stay out of search results", () => {
  it("noindex the sign-in, sign-up and password pages, which have nothing for a search to find", () => {
    for (const metadata of [loginMetadata, signupMetadata, forgotMetadata]) {
      expect(metadata.robots).toMatchObject({ index: false });
    }
  });

  it("leave a normal page indexable", () => {
    expect(pageMetadata({ title: "Docs", description: "d", path: "/docs" }).robots).toBeUndefined();
  });
});

// Search Console reports "Excluded by 'noindex' tag" for a page that carries the tag. Every page the
// site lists as public has to be free of it, and has to be in the sitemap, whatever it has on it today.
describe("the public pages", () => {
  const sitemapUrls = () => sitemap().map((entry) => entry.url);

  it("are all in the sitemap, including the blog index while it has no posts", () => {
    expect(BLOG_POSTS).toHaveLength(0);
    for (const page of PUBLIC_PAGES) expect(sitemapUrls()).toContain(absoluteUrl(page.path));
    expect(sitemapUrls()).toContain(absoluteUrl("/blog"));
  });

  it("are indexable: none carries a noindex tag", () => {
    const metadata: Record<string, Metadata> = {
      "/": homeMetadata,
      "/download": downloadMetadata,
      "/docs": docsMetadata,
      "/tutorials": tutorialsMetadata,
      "/about": aboutMetadata,
      "/blog": blogMetadata,
      "/contact": contactMetadata,
      "/feedback": feedbackMetadata,
      "/privacy": privacyMetadata,
    };
    // A page added to PUBLIC_PAGES has to be added above, so it cannot slip in unchecked.
    expect(Object.keys(metadata).sort()).toEqual(PUBLIC_PAGES.map((page) => page.path).sort());
    for (const [path, meta] of Object.entries(metadata)) {
      expect(meta.robots, path).toBeUndefined();
    }
  });

  it("keep the private pages out of the sitemap", () => {
    for (const path of ["/studio", "/login", "/signup", "/forgot-password", "/reset-password"]) {
      expect(sitemapUrls()).not.toContain(absoluteUrl(path));
    }
  });
});
