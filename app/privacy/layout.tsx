import type { ReactNode } from "react";
import { JsonLd } from "@/components/marketing/JsonLd";
import { breadcrumbs, pageMetadata } from "@/lib/seo";

// The page metadata and breadcrumbs live in this layout, with the other public pages.
export const metadata = pageMetadata({
  title: "Privacy Policy",
  description:
    "How DLWAY handles your information: what stays in your browser, what our servers store for your account, and the choices you have over your data.",
  path: "/privacy",
});

export default function PrivacyLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <JsonLd data={breadcrumbs([{ name: "Privacy", path: "/privacy" }])} />
      {children}
    </>
  );
}
