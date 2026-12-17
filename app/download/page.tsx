import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Checksums, DownloadHero, InstallCommand, PlatformColumns } from "@/components/marketing/DownloadPage";
import { latestDownloads } from "@/lib/downloads/assets";
import { readReleases, RELEASES_PAGE } from "@/lib/downloads/releases";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Download DLWAY Desktop for Windows, macOS and Linux",
  description: "Download DLWAY Desktop: a machine learning IDE with notebooks, native PyTorch training and the whole DLWAY Studio. Installers for Windows, macOS, Debian, Ubuntu, Fedora and Arch, or one command: curl -fsSL https://dlway.org/install.sh | sh",
  path: "/download",
});

// Rebuilt at most every ten minutes, so a new release appears without a deployment.
export const revalidate = 600;

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

const NOTES: { title: string; body: React.ReactNode }[] = [
  {
    title: "First launch",
    body: (
      <>
        The apps are not code-signed yet. On <span className="text-foreground">Windows</span>, SmartScreen asks: choose More info, then Run anyway. On a{" "}
        <span className="text-foreground">Mac</span>, the install command clears the warning for you; after a manual install run{" "}
        <code className="rounded bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[12px]">xattr -dr com.apple.quarantine /Applications/DLWAY.app</code>
      </>
    ),
  },
  {
    title: "Updates",
    body: "On Windows, macOS and with the AppImage, DLWAY offers new versions itself. With the .deb, .rpm and pacman packages, run the install command again or install the new package over the old one.",
  },
  {
    title: "Your data stays with you",
    body: "Projects are ordinary folders on your computer. AI is optional: a model on this computer, a cloud model with your own key, or none at all.",
  },
];

export default async function DownloadPage() {
  const releases = await readReleases();
  const downloads = latestDownloads(releases);
  const latest = releases.find((r) => !r.draft && !r.prerelease) ?? releases.find((r) => !r.draft);

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="relative overflow-hidden">
        <div aria-hidden="true" className="landing-atmosphere pointer-events-none absolute inset-x-0 top-0 h-[1200px] [mask-image:linear-gradient(to_bottom,black_50%,transparent)]" />

        {/* Hero */}
        <section className="container relative mx-auto flex max-w-6xl flex-col items-center px-6 pb-14 pt-32 text-center lg:pt-40">
          {latest && (
            <a
              href={latest.url}
              target="_blank"
              rel="noopener"
              className="mb-8 inline-flex items-center gap-2 rounded-full border border-border bg-card/70 px-3.5 py-1.5 text-xs text-muted-foreground backdrop-blur transition-colors hover:text-foreground"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
              Version {latest.version} · {dateFormat.format(new Date(latest.date))}
              <span className="text-foreground">What&apos;s new</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
          <h1 className="font-display text-[length:clamp(44px,6.4vw,80px)] font-bold leading-[1.02] tracking-[-0.03em]">
            Download <span className="landing-brand-text">DLWAY</span>
          </h1>
          <p className="mx-auto mt-6 max-w-[36rem] text-[length:clamp(16px,1.4vw,19px)] leading-[1.6] text-muted-foreground">
            The whole Studio inside a full code editor, on your own machine: your Python, PyTorch on your GPU, Jupyter notebooks, and files read straight from disk.
          </p>
          <div className="mt-10">
            <DownloadHero downloads={downloads} releasesPage={RELEASES_PAGE} />
          </div>
          <div className="mt-10 flex w-full flex-col items-center">
            <p className="mb-3 text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">or install with one command</p>
            <InstallCommand />
          </div>
        </section>

        {/* The app itself */}
        <section className="container relative mx-auto max-w-6xl px-6 pb-24" aria-label="DLWAY Desktop">
          <div className="relative">
            <div aria-hidden="true" className="absolute -inset-x-10 -top-10 bottom-10 rounded-[48px] bg-[radial-gradient(60%_60%_at_50%_30%,hsl(var(--primary)/0.25),transparent_70%)] blur-2xl" />
            <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0d0c12] shadow-[0_40px_120px_-20px_rgba(20,10,50,0.55)] ring-1 ring-black/5">
              <Image
                src="/download/desktop-app.webp"
                alt="DLWAY Desktop: the welcome screen with the file explorer, the start actions and the AI agent panel"
                width={2400}
                height={1500}
                sizes="(min-width: 1200px) 1100px, 100vw"
                priority
                className="h-auto w-full"
              />
            </div>
          </div>
        </section>

        {/* Every platform */}
        <section id="platforms" className="container relative mx-auto max-w-6xl scroll-mt-24 px-6 pb-20">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-[length:clamp(28px,3.2vw,40px)] font-bold tracking-[-0.02em]">Every platform</h2>
              <p className="mt-2 text-muted-foreground">One app, the same on all three.</p>
            </div>
            <a className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground" href={RELEASES_PAGE} target="_blank" rel="noopener">
              All releases on GitHub <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
          <PlatformColumns downloads={downloads} />
        </section>

        {/* Notes */}
        <section className="container relative mx-auto max-w-6xl px-6 pb-16">
          <div className="grid gap-8 border-t border-border pt-12 md:grid-cols-3">
            {NOTES.map((note) => (
              <div key={note.title} className="min-w-0">
                <h3 className="mb-2 font-semibold">{note.title}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">{note.body}</p>
              </div>
            ))}
          </div>
          <div className="mt-10">
            <Checksums downloads={downloads} />
          </div>
        </section>

        {/* Browser */}
        <section className="container relative mx-auto max-w-6xl px-6 pb-24">
          <div className="flex flex-wrap items-center justify-between gap-6 rounded-3xl border border-border bg-card px-8 py-8">
            <div>
              <h2 className="font-display text-2xl font-semibold tracking-[-0.01em]">Rather not install anything?</h2>
              <p className="mt-1 text-muted-foreground">The Studio runs in your browser too, with Python, SQL and training on your own machine.</p>
            </div>
            <Link href="/studio" className="group inline-flex items-center gap-2 rounded-xl border border-border bg-foreground/[0.04] px-5 py-3 font-semibold transition-colors hover:bg-foreground/[0.08]">
              Open the Studio
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </Link>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
