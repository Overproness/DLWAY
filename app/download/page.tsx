import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { DownloadTabs } from "@/components/marketing/DownloadTabs";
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

export default async function DownloadPage() {
  const downloads = latestDownloads(await readReleases());
  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="container mx-auto max-w-4xl px-6 pb-24 pt-32">
        <div className="mb-10 text-center">
          <h1 className="text-4xl font-semibold tracking-tight">Download DLWAY Desktop</h1>
          <p className="mx-auto mt-4 max-w-2xl text-muted-foreground">
            The whole Studio inside a full code editor, running natively: your own Python, PyTorch on your GPU, Jupyter notebooks, and files read straight from disk. Free for non-commercial use.
          </p>
        </div>
        <DownloadTabs downloads={downloads} releasesPage={RELEASES_PAGE} />
        <p className="mt-10 text-center text-sm text-muted-foreground">
          Nothing to install? <Link className="text-primary underline-offset-4 hover:underline" href="/studio">Open the Studio in your browser</Link>.
        </p>
      </main>
      <Footer />
    </div>
  );
}
