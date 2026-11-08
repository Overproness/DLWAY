import { headers } from "next/headers";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { JsonLd } from "@/components/marketing/JsonLd";
import { ForwardPassLanding } from "@/components/marketing/landing/ForwardPassLanding";
import { LandingOverview } from "@/components/marketing/landing/LandingOverview";
import { LANDING_FAQ, LANDING_MODULES } from "@/lib/content/landing";
import { isCrawler } from "@/lib/crawlers";
import { faqPage, pageMetadata, softwareApplication } from "@/lib/seo";
import { SITE_DESCRIPTION, SITE_TITLE } from "@/lib/site";

export const metadata = pageMetadata({ title: SITE_TITLE, absoluteTitle: true, description: SITE_DESCRIPTION, path: "/" });

export default async function Home() {
  // A crawler is given the page without the 3D scene (see ForwardPassLanding). The root layout already
  // reads the request's headers, so this page is rendered for each request either way, and no cache
  // can hand one visitor the other's version.
  const crawler = isCrawler((await headers()).get("user-agent"));

  return (
    <>
      <JsonLd data={softwareApplication(LANDING_MODULES.map((module) => `${module.name}: ${module.summary}`))} />
      <JsonLd data={faqPage(LANDING_FAQ)} />
      <Navbar />
      <main>
        {/* The 3D journey: six short chapters over a WebGL scene, rendered on the server as ordinary
            headings and paragraphs that the scene then animates. */}
        <ForwardPassLanding crawler={crawler} enhanced={process.env.NEXT_PUBLIC_LANDING_REFINEMENTS !== "false"} />
        {/* The same product in plain sections, for readers and crawlers that will not fly through it. */}
        <LandingOverview />
      </main>
      {/* Positioned so it paints above the landing's fixed scene layers. */}
      <div className="relative z-[2]">
        <Footer />
      </div>
    </>
  );
}
