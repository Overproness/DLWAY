# Fonts

Variable woff2 files, latin subset, loaded by `app/layout.tsx` with `next/font/local`.

| File | Family | Weights | Source |
| --- | --- | --- | --- |
| `Inter-latin-variable.woff2` | Inter | 100-900 | https://fonts.googleapis.com/css2?family=Inter:wght@100..900 (the `/* latin */` file) |
| `SpaceGrotesk-latin-variable.woff2` | Space Grotesk | 300-700 | https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@300..700 |
| `JetBrainsMono-latin-variable.woff2` | JetBrains Mono | 100-800 | https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@100..800 |

All three are licensed under the SIL Open Font License 1.1 (https://openfontlicense.org), which allows
bundling and redistribution.

They are vendored because `next/font/google` fetched the stylesheet from Google on every `next dev` and
`next build`, and Google intermittently answers with `fonts.gstatic.com/l/font?kit=...&skey=...` URLs that
Turbopack's loader cannot parse (it crashes with "next/font/google queries have exactly one entry").

To refresh a file: request the stylesheet above with a Chrome user agent, retry until the URLs look like
`fonts.gstatic.com/s/<family>/vNN/<name>.woff2`, and download the one under the `/* latin */` comment.
Characters outside the latin subset (Cyrillic, Greek, Vietnamese, extended Latin) fall back to the system font.
