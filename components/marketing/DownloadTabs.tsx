"use client";

// The download page's platforms: one tab each, the visitor's own first. Every button goes through /api/downloads,
// which counts it and sends the browser on to the release file.

import { useEffect, useState } from "react";
import { Apple, Check, Copy, Download as DownloadIcon, Monitor, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Download, DownloadId } from "@/lib/downloads/assets";

type Platform = "windows" | "mac" | "linux";
type Downloads = Partial<Record<DownloadId, Download>>;

const megabytes = (bytes: number) => `${Math.round(bytes / 1_048_576)} MB`;

function platformOf(userAgent: string): Platform {
  if (/Mac OS X|Macintosh/i.test(userAgent) && !/iPhone|iPad/i.test(userAgent)) return "mac";
  if (/Linux|X11/i.test(userAgent) && !/Android/i.test(userAgent)) return "linux";
  return "windows";
}

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 font-mono text-xs">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap">{text}</code>
      <button
        type="button"
        aria-label="Copy the command"
        className="shrink-0 text-muted-foreground hover:text-foreground"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
      </button>
    </div>
  );
}

function Card({ download, id, title, detail, command, note }: { download?: Download; id: DownloadId; title: string; detail: string; command?: (name: string) => string; note?: string }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card/40 p-5" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">{detail}</p>
        </div>
        {download ? (
          <Button asChild>
            <a href={`/api/downloads/${id}`} rel="nofollow">
              <DownloadIcon className="mr-2 h-4 w-4" />
              Download {download.version}
            </a>
          </Button>
        ) : (
          <Button disabled variant="outline">Not released yet</Button>
        )}
      </div>
      {download && (
        <p className="break-all text-xs text-muted-foreground">
          {download.name} · {megabytes(download.size)} · {download.date.slice(0, 10)}
          {download.prerelease ? " · early release" : ""}
          {download.digest ? ` · ${download.digest}` : ""}
        </p>
      )}
      {download && command && <Command text={command(download.name)} />}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </section>
  );
}

export function DownloadTabs({ downloads, releasesPage }: { downloads: Downloads; releasesPage: string }) {
  const [platform, setPlatform] = useState<Platform>("windows");
  useEffect(() => {
    // The server does not know who is asking; the tab moves once the page is in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlatform(platformOf(navigator.userAgent));
  }, []);

  return (
    <>
      <Tabs value={platform} onValueChange={(v) => setPlatform(v as Platform)}>
        <TabsList className="mx-auto mb-6 grid w-full max-w-md grid-cols-3">
          <TabsTrigger value="windows"><Monitor className="mr-2 h-4 w-4" />Windows</TabsTrigger>
          <TabsTrigger value="mac"><Apple className="mr-2 h-4 w-4" />macOS</TabsTrigger>
          <TabsTrigger value="linux"><Terminal className="mr-2 h-4 w-4" />Linux</TabsTrigger>
        </TabsList>

        <TabsContent value="windows" className="space-y-4">
          <Card id="windows" download={downloads.windows} title="Windows 10 and 11" detail="64-bit installer. Installs for your user only, no administrator rights needed." note="The installer is not code-signed yet, so SmartScreen warns about it: choose More info, then Run anyway." />
        </TabsContent>

        <TabsContent value="mac" className="space-y-4">
          <Card id="mac-arm64" download={downloads["mac-arm64"]} title="Apple Silicon" detail="M1 and newer." />
          <Card id="mac-x64" download={downloads["mac-x64"]} title="Intel Macs" detail="64-bit Intel processors." />
          {(downloads["mac-arm64"] || downloads["mac-x64"]) && (
            <div className="space-y-2 rounded-xl border border-border p-5 text-sm text-muted-foreground">
              <p>The macOS build is not notarised by Apple yet. After dragging DLWAY to Applications, allow it once:</p>
              <Command text="xattr -dr com.apple.quarantine /Applications/DLWAY.app" />
            </div>
          )}
        </TabsContent>

        <TabsContent value="linux" className="space-y-4">
          <p className="text-center text-sm text-muted-foreground">64-bit (x86_64). Pick the package for your distribution, or the AppImage for any with WebKitGTK 4.1.</p>
          <Card id="deb" download={downloads.deb} title="Debian, Ubuntu, Mint, Pop!_OS" detail=".deb package. Ubuntu 22.04, Debian 12 or newer." command={(name) => `sudo apt install ./${name}`} />
          <Card id="rpm" download={downloads.rpm} title="Fedora, RHEL, openSUSE" detail=".rpm package." command={(name) => `sudo dnf install ./${name}`} />
          <Card id="arch" download={downloads.arch} title="Arch, Manjaro, EndeavourOS" detail="pacman package." command={(name) => `sudo pacman -U ./${name}`} />
          <Card id="appimage" download={downloads.appimage} title="Any distribution" detail="AppImage: no installation, and it updates itself." command={(name) => `chmod +x ${name} && ./${name}`} />
        </TabsContent>
      </Tabs>
      <p className="mt-6 text-center text-sm">
        <a className="text-primary underline-offset-4 hover:underline" href={releasesPage} target="_blank" rel="noopener">
          All releases and release notes
        </a>
      </p>
    </>
  );
}
