import { DocArticle, docMetadata } from "@/components/marketing/docs/DocArticle";
import { DOCS_HOME_SLUG } from "@/lib/content/docs";

// The documentation's front page. Every other page has its own URL under /docs/<slug>
// (app/docs/[slug]); the pages themselves are written in lib/content/docs.ts.
export const metadata = docMetadata(DOCS_HOME_SLUG);

export default function DocsPage() {
  return <DocArticle slug={DOCS_HOME_SLUG} />;
}
