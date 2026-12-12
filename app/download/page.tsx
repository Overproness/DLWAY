import type { Metadata } from "next";
import { Check, Minus } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Checksums, DownloadHero, DownloadList, MacFirstLaunch, StudioLink } from "@/components/marketing/DownloadPage";
import { latestDownloads } from "@/lib/downloads/assets";
import { readReleases, RELEASES_PAGE } from "@/lib/downloads/releases";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Download DLWAY Desktop for Windows, macOS and Linux",
  description: "Download DLWAY Desktop: a machine learning IDE with notebooks, native PyTorch training and the whole DLWAY Studio. Installers for Windows, macOS, Debian, Ubuntu, Fedora and Arch.",
  path: "/download",
});

// Rebuilt at most every ten minutes, so a new release appears without a deployment.
export const revalidate = 600;

const EYEBROW = "mb-3.5 font-display text-[12.5px] font-semibold uppercase tracking-[0.15em] text-accent-text";
const H2 = "font-display text-[length:clamp(28px,3.4vw,40px)] font-bold leading-[1.08] tracking-[-0.02em]";

// What the desktop app adds to the browser Studio (DLWAY-IDE/docs/desktop-differences.md).
const COMPARISON: { what: string; browser: string | boolean; desktop: string | boolean }[] = [
  { what: "Python", browser: "In the page (Pyodide)", desktop: "Your own Python and environments" },
  { what: "Training", browser: "TensorFlow.js on WebGPU", desktop: "Also PyTorch on your NVIDIA GPU" },
  { what: "Data", browser: "Up to 16 MB or 200,000 rows a file", desktop: "Large files read from disk" },
  { what: "Notebooks", browser: true, desktop: "In a full code editor" },
  { what: "Works offline", browser: false, desktop: true },
  { what: "Accounts and sharing", browser: true, desktop: "Not yet" },
];

function Cell({ value }: { value: string | boolean }) {
  if (value === true) return <Check className="h-4 w-4 text-success" aria-label="Yes" />;
  if (value === false) return <Minus className="h-4 w-4 text-muted-foreground" aria-label="No" />;
  return <>{value}</>;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export default async function DownloadPage() {
  const releases = await readReleases();
  const downloads = latestDownloads(releases);
  const latest = releases.find((r) => !r.draft && !r.prerelease) ?? releases.find((r) => !r.draft);

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="relative overflow-hidden">
        <div aria-hidden="true" className="landing-atmosphere pointer-events-none absolute inset-x-0 top-0 h-[1100px] [mask-image:linear-gradient(to_bottom,black_55%,transparent)]" />

        <section className="container relative mx-auto grid max-w-6xl gap-14 px-6 pb-20 pt-32 lg:grid-cols-[1.1fr_1fr] lg:items-center lg:pt-40">
          <div>
            <p className={EYEBROW}>
              DLWAY Desktop{latest ? ` · ${latest.version}` : ""}
            </p>
            <h1 className="mb-6 font-display text-[length:clamp(40px,5.4vw,68px)] font-bold leading-[1.04] tracking-[-0.022em]">
              The Studio, on <em className="landing-brand-text not-italic">your machine.</em>
            </h1>
            <p className="mb-9 max-w-[32rem] text-[length:clamp(16px,1.4vw,18px)] leading-[1.6] text-muted-foreground">
              Everything in the browser Studio, inside a full code editor: your own Python, PyTorch on your GPU, Jupyter notebooks, and files read straight from disk.
            </p>
            <DownloadHero downloads={downloads} releasesPage={RELEASES_PAGE} />
            {latest && (
              <p className="mt-8 text-sm text-muted-foreground">
                Released {dateFormat.format(new Date(latest.date))} ·{" "}
                <a className="underline decoration-border underline-offset-4 hover:text-foreground hover:decoration-foreground" href={latest.url} target="_blank" rel="noopener">
                  What&apos;s new
                </a>{" "}
                · Free for non-commercial use
              </p>
            )}
          </div>

          <div className="landing-card overflow-hidden rounded-2xl border border-border">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">What DLWAY Desktop adds to the browser Studio</caption>
              <thead>
                <tr className="border-b border-border text-[12px] uppercase tracking-[0.12em] text-muted-foreground">
                  <th scope="col" className="px-5 py-3.5 font-semibold"><span className="sr-only">Feature</span></th>
                  <th scope="col" className="px-3 py-3.5 font-semibold">Browser</th>
                  <th scope="col" className="px-5 py-3.5 font-semibold text-foreground">Desktop</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {COMPARISON.map((row) => (
                  <tr key={row.what}>
                    <th scope="row" className="px-5 py-3.5 font-medium">{row.what}</th>
                    <td className="px-3 py-3.5 text-muted-foreground"><Cell value={row.browser} /></td>
                    <td className="px-5 py-3.5"><Cell value={row.desktop} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section id="all-downloads" className="container relative mx-auto max-w-6xl scroll-mt-24 px-6 pb-20">
          <div className="max-w-4xl">
          <h2 className={`${H2} mb-10`}>Every platform</h2>
          <DownloadList downloads={downloads} />
          <p className="mt-6 text-sm">
            <a className="text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground hover:decoration-foreground" href={RELEASES_PAGE} target="_blank" rel="noopener">
              All releases and release notes on GitHub
            </a>
          </p>
          </div>
        </section>

        <section className="container relative mx-auto max-w-6xl px-6 pb-24">
          <div className="max-w-4xl">
          <h2 className={`${H2} mb-8`}>Before you open it</h2>
          <div className="grid gap-x-10 gap-y-8 text-[15px] leading-[1.6] md:grid-cols-3 [&>*]:min-w-0">
            <div>
              <h3 className="mb-2 font-semibold">Windows</h3>
              <p className="text-muted-foreground">The installer is not code-signed yet, so SmartScreen warns about it. Choose <span className="text-foreground">More info</span>, then <span className="text-foreground">Run anyway</span>.</p>
            </div>
            <div>
              <h3 className="mb-2 font-semibold">macOS</h3>
              <p className="mb-3 text-muted-foreground">The app is not notarised by Apple yet. Drag DLWAY to Applications, then allow it once in Terminal:</p>
              <MacFirstLaunch />
            </div>
            <div>
              <h3 className="mb-2 font-semibold">Updates</h3>
              <p className="text-muted-foreground">On Windows, macOS and with the AppImage, DLWAY offers new versions itself. With the .deb, .rpm and pacman packages, install the new package over the old one.</p>
            </div>
          </div>
          <div className="mt-12">
            <Checksums downloads={downloads} />
          </div>
          </div>
        </section>

        <section className="border-t border-border">
          <div className="container mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-12">
            <p className="text-muted-foreground">Nothing to install? Everything except native Python and GPU training runs in the browser.</p>
            <StudioLink />
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
