import "./globals.css";
import Providers from "./providers";
import type { Metadata, Viewport } from 'next';
import { Inter, Space_Grotesk, JetBrains_Mono } from 'next/font/google';
import { headers } from 'next/headers';
import { JsonLd } from "@/components/marketing/JsonLd";
import { siteGraph } from "@/lib/seo";
import { SITE_DESCRIPTION, SITE_KEYWORDS, SITE_NAME_PLAIN, SITE_TITLE, siteUrl } from "@/lib/site";

// Self-hosted at build time (next/font downloads once during `next build`/`next dev`
// and serves the files from /_next/static). Avoids the runtime CSS @import from
// fonts.googleapis.com, which needs its own CSP allowance and blocks on a
// cross-origin round trip; this also means no FOUC/layout shift from a late-
// loading stylesheet.
const inter = Inter({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700', '800', '900'],
  variable: '--font-inter',
  display: 'swap',
});
const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-space-grotesk',
  display: 'swap',
});
const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

// Site-wide defaults. Each public page adds its own title, description and canonical URL through
// pageMetadata (lib/seo.ts); no canonical is set here, because a page would inherit it and
// declare itself a copy of the home page.
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: SITE_TITLE, template: `%s | ${SITE_NAME_PLAIN}` },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME_PLAIN,
  keywords: SITE_KEYWORDS,
  authors: [{ name: SITE_NAME_PLAIN, url: "/about" }],
  creator: SITE_NAME_PLAIN,
  publisher: SITE_NAME_PLAIN,
  category: "technology",
  openGraph: {
    type: "website",
    siteName: SITE_NAME_PLAIN,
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
