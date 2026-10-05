import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { DocArticle, docMetadata } from "@/components/marketing/docs/DocArticle";
import { DOCS_HOME_SLUG, findDoc } from "@/lib/content/docs";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  return docMetadata(slug);
}

export default async function DocPage({ params }: Props) {
  const { slug } = await params;
  // The first page is served at /docs; one URL per page.
  if (slug === DOCS_HOME_SLUG) permanentRedirect("/docs");
  if (!findDoc(slug)) notFound();
  return <DocArticle slug={slug} />;
}
