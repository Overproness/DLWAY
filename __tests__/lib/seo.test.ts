import { describe, it, expect } from "vitest";
import { DOC_PAGES } from "../../lib/content/docs";
import { LANDING_FAQ, LANDING_MODULES } from "../../lib/content/landing";
import { TUTORIALS } from "../../lib/content/tutorials";
import { faqPage, pageMetadata, siteGraph, softwareApplication } from "../../lib/seo";
import { PUBLIC_PAGES, SITE_DESCRIPTION, SITE_KEYWORDS, SITE_NAME, SITE_TAGLINE, SITE_TITLE, SOCIAL_IMAGE, SOCIAL_PROFILES } from "../../lib/site";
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
