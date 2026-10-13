import { buildLlmsTxt } from "@/lib/llms";

// Built once at deploy time from the content modules. A plain text file, so a model or a checker reads it as it is.
export const dynamic = "force-static";

export function GET() {
  return new Response(buildLlmsTxt(), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600, s-maxage=86400" },
  });
}
