import type { ReactNode } from "react";
import { JsonLd } from "@/components/marketing/JsonLd";
import { breadcrumbs, pageMetadata } from "@/lib/seo";

// The page itself is a client component, which cannot export metadata; this layout carries it.
export const metadata = pageMetadata({
  title: "About DLWAY: the Team and the Mission",
  description:
    "DLWAY is built by two data science students who wanted machine learning without setup, cloud bills or uploading data. Meet the team and read the story so far.",
  path: "/about",
});

export default function AboutLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <JsonLd data={breadcrumbs([{ name: "About", path: "/about" }])} />
      {children}
    </>
  );
}
