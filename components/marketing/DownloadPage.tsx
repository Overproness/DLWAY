"use client";

// The download page's interactive parts. The hero offers the visitor's own platform; the list below has every file.
// Every download goes through /api/downloads/<id>, which counts it and sends the browser on to the release file.

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowRight, Check, Copy, Download as DownloadIcon, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Download, DownloadId } from "@/lib/downloads/assets";

export type Downloads = Partial<Record<DownloadId, Download>>;
type Platform = "windows" | "mac" | "linux";
type MacChip = "arm" | "intel";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const BTN_PRIMARY = cn(
  "landing-brand group inline-flex items-center gap-2.5 rounded-[13px] px-7 py-4 text-base font-semibold text-primary-foreground",
  "shadow-[0_8px_26px_hsl(var(--primary)/0.32)] transition-[transform,box-shadow] duration-200 hover:-translate-y-px hover:shadow-[0_14px_34px_hsl(var(--primary)/0.42)]",
  FOCUS,
);
const BTN_GHOST = cn(
  "inline-flex items-center gap-2 rounded-[13px] border border-border bg-foreground/[0.04] px-6 py-4 text-base font-semibold text-foreground transition-colors hover:bg-foreground/[0.08]",
  FOCUS,
);

const megabytes = (bytes: number) => `${Math.round(bytes / 1_048_576)} MB`;
const extension = (name: string) => (name.endsWith(".pkg.tar.zst") ? ".pkg.tar.zst" : name.slice(name.lastIndexOf(".")));

interface Row {
  id: DownloadId;
  platform: Platform;
  title: string;
  detail: string;
  command?: (file: string) => string;
}

const ROWS: Row[] = [
  { id: "windows", platform: "windows", title: "Windows 10 and 11", detail: "64-bit installer, for your user only. No administrator rights needed." },
  { id: "mac-arm64", platform: "mac", title: "macOS, Apple silicon", detail: "M1 and newer. macOS 11 or later." },
  { id: "mac-x64", platform: "mac", title: "macOS, Intel", detail: "Intel processors. macOS 11 or later." },
  { id: "deb", platform: "linux", title: "Debian, Ubuntu, Mint, Pop!_OS", detail: "Ubuntu 22.04, Debian 12 or newer.", command: (f) => `sudo apt install ./${f}` },
  { id: "rpm", platform: "linux", title: "Fedora, RHEL, openSUSE", detail: "Current Fedora and RHEL 9 or newer.", command: (f) => `sudo dnf install ./${f}` },
  { id: "arch", platform: "linux", title: "Arch, Manjaro, EndeavourOS", detail: "A pacman package.", command: (f) => `sudo pacman -U ./${f}` },
  { id: "appimage", platform: "linux", title: "Any other distribution", detail: "AppImage: nothing to install, and it updates itself.", command: (f) => `chmod +x ${f} && ./${f}` },
];

const GROUPS: { platform: Platform; label: string }[] = [
  { platform: "windows", label: "Windows" },
  { platform: "mac", label: "macOS" },
  { platform: "linux", label: "Linux (x86_64)" },
];

function platformOf(userAgent: string): Platform {
  if (/Mac OS X|Macintosh/i.test(userAgent) && !/iPhone|iPad/i.test(userAgent)) return "mac";
  if (/Linux|X11/i.test(userAgent) && !/Android/i.test(userAgent)) return "linux";
  return "windows";
}

/** The visitor's platform, and for a Mac which chip when the browser says (Chromium does; Safari and Firefox do not). */
function useVisitor(): { platform: Platform; chip: MacChip } {
  const [visitor, setVisitor] = useState<{ platform: Platform; chip: MacChip }>({ platform: "windows", chip: "arm" });
  useEffect(() => {
    // The server does not know who is asking; the offer changes once the page is in the browser.
    const platform = platformOf(navigator.userAgent);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVisitor({ platform, chip: "arm" });
    const data = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(hints: string[]): Promise<{ architecture?: string }> } }).userAgentData;
    if (platform === "mac" && data) {
      void data
        .getHighEntropyValues(["architecture"])
        .then((values) => {
          if (values.architecture === "x86") setVisitor({ platform, chip: "intel" });
        })
        .catch(() => undefined);
    }
  }, []);
  return visitor;
}

function CopyCommand({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start gap-3 rounded-lg bg-foreground/[0.04] py-1.5 pl-3 pr-1.5 font-mono text-[12.5px]">
      <span aria-hidden="true" className="select-none pt-1.5 text-muted-foreground">$</span>
      <code className="min-w-0 flex-1 whitespace-pre-wrap py-1.5 [overflow-wrap:anywhere]">{text}</code>
      <button
        type="button"
        aria-label={copied ? "Copied" : `Copy: ${text}`}
        className={cn("shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground", FOCUS)}
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}

const OFFER: Record<Platform, { label: string; id: (chip: MacChip) => DownloadId }> = {
  windows: { label: "Windows", id: () => "windows" },
  mac: { label: "macOS", id: (chip) => (chip === "intel" ? "mac-x64" : "mac-arm64") },
  linux: { label: "Linux", id: () => "deb" },
};

export function DownloadHero({ downloads, releasesPage }: { downloads: Downloads; releasesPage: string }) {
  const { platform, chip } = useVisitor();
  const id = OFFER[platform].id(chip);
  const file = downloads[id];
  const row = ROWS.find((r) => r.id === id);

  if (!file) {
    return (
      <div className="flex flex-wrap gap-3">
        <a className={BTN_PRIMARY} href={releasesPage} target="_blank" rel="noopener">
          See the releases on GitHub
          <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-[3px]" aria-hidden="true" />
        </a>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap gap-3">
        <a className={BTN_PRIMARY} href={`/api/downloads/${id}`} rel="nofollow">
          <DownloadIcon className="h-[18px] w-[18px]" aria-hidden="true" />
          Download for {OFFER[platform].label}
        </a>
        <a className={BTN_GHOST} href="#all-downloads">
          Other platforms
          <ArrowDown className="h-4 w-4" aria-hidden="true" />
        </a>
      </div>
      <p className="mt-4 font-mono text-[12.5px] text-muted-foreground">
        {row?.title.replace(/^macOS, /, "")} · {extension(file.name)} · {megabytes(file.size)}
        {platform === "mac" && (
          <>
            {" · "}
            <a className="text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground" href={`/api/downloads/${chip === "intel" ? "mac-arm64" : "mac-x64"}`} rel="nofollow">
              {chip === "intel" ? "Apple silicon?" : "Intel Mac?"}
            </a>
          </>
        )}
        {platform === "linux" && " · Fedora, Arch and AppImage below"}
      </p>
    </div>
  );
}

export function DownloadList({ downloads }: { downloads: Downloads }) {
  const { platform, chip } = useVisitor();
  const mine = OFFER[platform].id(chip);

  return (
    <div className="space-y-10">
      {GROUPS.map((group) => (
        <section key={group.platform} aria-labelledby={`group-${group.platform}`}>
          <h3 id={`group-${group.platform}`} className="mb-3 font-display text-[12.5px] font-semibold uppercase tracking-[0.15em] text-muted-foreground">
            {group.label}
          </h3>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {ROWS.filter((r) => r.platform === group.platform).map((row) => {
              const file = downloads[row.id];
              const highlighted = row.id === mine;
              return (
                <li key={row.id} className={cn("px-5 py-4 sm:px-6", highlighted && "bg-primary/[0.04]")}>
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                    <div className="min-w-[14rem] flex-1">
                      <p className="font-medium">
                        {row.title}
                        {highlighted && <span className="ml-2 whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 align-[2px] text-[11px] font-semibold text-primary">Your system</span>}
                      </p>
                      <p className="mt-0.5 text-sm text-muted-foreground">{row.detail}</p>
                    </div>
                    {file ? (
                      <>
                        <span className="font-mono text-[12.5px] text-muted-foreground">
                          {extension(file.name)} · {megabytes(file.size)}
                        </span>
                        <a
                          href={`/api/downloads/${row.id}`}
                          rel="nofollow"
                          aria-label={`Download for ${row.title}`}
                          className={cn(
                            "inline-flex items-center gap-2 rounded-[10px] px-4 py-2 text-sm font-semibold transition-colors",
                            highlighted ? "landing-brand text-primary-foreground shadow-[0_6px_18px_hsl(var(--primary)/0.28)]" : "border border-border hover:bg-foreground/[0.05]",
                            FOCUS,
                          )}
                        >
                          <DownloadIcon className="h-4 w-4" aria-hidden="true" />
                          Download
                        </a>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                        <Minus className="h-4 w-4" aria-hidden="true" />
                        Not in this release
                      </span>
                    )}
                  </div>
                  {file && row.command && (
                    <div className="mt-3">
                      <CopyCommand text={row.command(file.name)} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function MacFirstLaunch() {
  return <CopyCommand text="xattr -dr com.apple.quarantine /Applications/DLWAY.app" />;
}

export function Checksums({ downloads }: { downloads: Downloads }) {
  const files = ROWS.map((r) => downloads[r.id]).filter((d): d is Download => Boolean(d?.digest));
  if (files.length === 0) return null;
  return (
    <details className="group rounded-2xl border border-border bg-card px-5 py-4 sm:px-6">
      <summary className={cn("cursor-pointer list-none font-medium marker:hidden [&::-webkit-details-marker]:hidden", FOCUS)}>
        <span className="inline-flex items-center gap-2">
          <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
          SHA-256 checksums
        </span>
      </summary>
      <dl className="mt-4 space-y-3 font-mono text-[12px]">
        {files.map((file) => (
          <div key={file.id}>
            <dt className="text-foreground">{file.name}</dt>
            <dd className="break-all text-muted-foreground">{file.digest?.replace(/^sha256:/, "")}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function StudioLink() {
  return (
    <Link href="/studio" className="group inline-flex items-center gap-1.5 font-semibold text-primary">
      Open the Studio in your browser
      <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-[3px]" aria-hidden="true" />
    </Link>
  );
}
