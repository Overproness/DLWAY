import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { JsonLd } from "@/components/marketing/JsonLd";
import { FeedbackForm } from "@/components/marketing/FeedbackForm";
import { isFeedbackModule } from "@/lib/feedback";
import { breadcrumbs, pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Report a Bug or Suggest an Idea",
  description: "Tell the DLWAY team about a bug or an idea. Pick the module it is about and the report goes straight to our support inbox.",
  path: "/feedback",
});

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function FeedbackPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const moduleParam = first(params.module);
  const kind = first(params.kind) === "suggestion" ? "suggestion" : "bug";
  // Only a path, and only the start of one: it is shown to us as "the page you were on".
  const from = first(params.from);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <JsonLd data={breadcrumbs([{ name: "Report a bug or suggest an idea", path: "/feedback" }])} />
      <Navbar />
      <main className="flex-1 pb-20 pt-24">
        <div className="mx-auto max-w-2xl px-6">
          <div className="mb-8 text-center">
            <h1 className="font-display text-4xl font-bold tracking-tight">Report a bug or suggest an idea</h1>
            <p className="mt-3 text-muted-foreground">Choose the module it is about, tell us what you found or what you would like, and it goes straight to our support inbox.</p>
          </div>
          <FeedbackForm initialKind={kind} initialModule={isFeedbackModule(moduleParam) ? moduleParam : ""} from={from && from.startsWith("/") ? from.slice(0, 300) : undefined} />
        </div>
      </main>
      <Footer />
    </div>
  );
}
