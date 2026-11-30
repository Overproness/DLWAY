import "./globals.css";
import Providers from "./providers";
import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { headers } from 'next/headers';
import { JsonLd } from "@/components/marketing/JsonLd";
import { siteGraph } from "@/lib/seo";
import { SITE_DESCRIPTION, SITE_KEYWORDS, SITE_NAME, SITE_TITLE, siteUrl } from "@/lib/site";

// Self-hosted: the three families are variable woff2 files (latin subset) kept in app/fonts, so neither
// `next dev` nor `next build` needs to reach Google. next/font/google did, and Google sometimes answers with
// a stylesheet format (fonts.gstatic.com/l/font?kit=...&skey=...) that Turbopack cannot parse, which crashed
// every page in dev with "next/font/google queries have exactly one entry". See app/fonts/README.md.
// next/font/local serves them from /_next/static, so there is still no runtime request to a font CDN and no
// layout shift from a late stylesheet.
const inter = localFont({
  src: './fonts/Inter-latin-variable.woff2',
  weight: '100 900',
  variable: '--font-inter',
  display: 'swap',
});
const spaceGrotesk = localFont({
  src: './fonts/SpaceGrotesk-latin-variable.woff2',
  weight: '300 700',
  variable: '--font-space-grotesk',
  display: 'swap',
});
const jetbrainsMono = localFont({
  src: './fonts/JetBrainsMono-latin-variable.woff2',
  weight: '100 800',
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

// Site-wide defaults. Each public page adds its own title, description and canonical URL through
// pageMetadata (lib/seo.ts); no canonical is set here, because a page would inherit it and
// declare itself a copy of the home page.
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: SITE_TITLE, template: `%s | ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: SITE_KEYWORDS,
  authors: [{ name: SITE_NAME, url: "/about" }],
  creator: SITE_NAME,
  publisher: SITE_NAME,
  category: "technology",
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    locale: "en_US",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
  twitter: { card: "summary_large_image", title: SITE_TITLE, description: SITE_DESCRIPTION },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 },
  },
  formatDetection: { telephone: false, email: false, address: false },
};

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // proxy.ts mints a fresh CSP nonce per request; reading headers() here (in
  // addition to opting this layout into per-request dynamic rendering, which
  // is what actually gets Next's own hydration inline scripts stamped with a
  // matching nonce) also lets us hand the nonce to client code that builds
  // its own inline scripts at runtime (see the <meta> tag below —
  // ChartArea.tsx's sandboxed D3 iframe reads it from there, since a
  // srcDoc iframe inherits this document's CSP but has no response of its
  // own to carry the nonce).
  const nonce = (await headers()).get('x-nonce');

  return (
    <html
      lang="en"
      className={`${inter.variable} ${spaceGrotesk.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        {nonce && <meta name="csp-nonce" content={nonce} />}
      </head>
      <body>
        <JsonLd data={siteGraph()} />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
