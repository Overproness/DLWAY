import type { ReactNode } from "react";
import { JsonLd } from "@/components/marketing/JsonLd";
import { breadcrumbs, pageMetadata } from "@/lib/seo";

// The page itself is a client component, which cannot export metadata; this layout carries it.
export const metadata = pageMetadata({
  title: "Contact the DLWAY Team",
  description:
    "Have a question, an idea or a partnership in mind? Send the DLWAY team a message and we will get back to you.",
  path: "/contact",
});

export default function ContactLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <JsonLd data={breadcrumbs([{ name: "Contact", path: "/contact" }])} />
      {children}
    </>
  );
}
