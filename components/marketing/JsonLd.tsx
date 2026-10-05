/**
 * Structured data for search engines, as a JSON-LD data block. A native <script>: it is data,
 * not code, so the Content-Security-Policy's script rules do not apply to it. `<` is escaped so
 * no string inside the payload can close the tag.
 */
export function JsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
