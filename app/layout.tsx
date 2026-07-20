import "./globals.css";
import Providers from "./providers";
import { Metadata } from 'next';
import { Inter, Space_Grotesk, JetBrains_Mono } from 'next/font/google';
import { headers } from 'next/headers';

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

export const metadata: Metadata = {
  title: 'DLWΛY - Deep Learning, Your Way',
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
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}