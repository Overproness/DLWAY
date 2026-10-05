import type { Metadata } from "next";
import { Studio } from "@/components/studio/StudioShell";
import { STUDIO_ROOT, parseStudioPath, studioTitle } from "@/lib/studio/views";

// One route for every Studio view (/studio, /studio/datahub, /studio/explorer/search, …). The
// shell reads the view from the address and moves between views with the History API, so its
// mounted panels survive a switch; lib/studio/views.ts holds the mapping.
//
// Studio sits behind sign-in (proxy.ts), so there is nothing here for a search engine to index.
export async function generateMetadata({ params }: { params: Promise<{ view?: string[] }> }): Promise<Metadata> {
  const { view = [] } = await params;
  const at = parseStudioPath(`${STUDIO_ROOT}/${view.join("/")}`);
  return {
    // The bare /studio opens the Explorer.
    title: studioTitle(at?.view ?? "code"),
    robots: { index: false, follow: false },
  };
}

export default function StudioPage() {
  return <Studio />;
}
