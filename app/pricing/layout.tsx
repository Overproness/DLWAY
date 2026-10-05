import type { ReactNode } from "react";
import { JsonLd } from "@/components/marketing/JsonLd";
import { breadcrumbs, pageMetadata } from "@/lib/seo";

// The page itself is a client component, which cannot export metadata; this layout carries it.
export const metadata = pageMetadata({
  title: "Pricing: Free, Pro and Max Plans",
  description:
    "DLWAY is free to start, with no credit card. Compare the Free, Pro and Max plans: API calls, storage, model deployments, GPU training and support.",
  path: "/pricing",
});

export default function PricingLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <JsonLd data={breadcrumbs([{ name: "Pricing", path: "/pricing" }])} />
      {children}
    </>
  );
}
