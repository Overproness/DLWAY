"use client";

// The download page's interactive parts: the button for the visitor's own system, the one-line install command, the
// platform columns and the checksums. Every download goes through /api/downloads/<id>, which counts it and sends the
// browser on to the release file on GitHub.

import { useEffect, useState } from "react";
import { siApple, siArchlinux, siDebian, siFedora, siLinux } from "simple-icons";
import { Check, ChevronRight, Copy, Download as DownloadIcon, Package } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Download, DownloadId } from "@/lib/downloads/assets";

export type Downloads = Partial<Record<DownloadId, Download>>;
type Platform = "windows" | "mac" | "linux";
type MacChip = "arm" | "intel";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const megabytes = (bytes: number) => `${Math.round(bytes / 1_048_576)} MB`;

// ---- icons ---------------------------------------------------------------------------------------------------------------------------

function BrandIcon({ path, className }: { path: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={cn("fill-current", className)}>
      <path d={path} />
    </svg>
  );
}

/** Four panes: Microsoft does not license its logo to icon sets, so this is drawn here. */
function WindowsIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={cn("fill-current", className)}>
      <path d="M3 3h8.5v8.5H3zM12.5 3H21v8.5h-8.5zM3 12.5h8.5V21H3zM12.5 12.5H21V21h-8.5z" />
    </svg>
  );
}

export function PlatformIcon({ platform, className }: { platform: Platform; className?: string }) {
  if (platform === "windows") return <WindowsIcon className={className} />;
  return <BrandIcon path={platform === "mac" ? siApple.path : siLinux.path} className={className} />;
}

// ---- who is visiting ------------------------------------------------------------------------------------------------------------------

function platformOf(userAgent: string): Platform {
  if (/Mac OS X|Macintosh/i.test(userAgent) && !/iPhone|iPad/i.test(userAgent)) return "mac";
  if (/Linux|X11/i.test(userAgent) && !/Android/i.test(userAgent)) return "linux";
  return "windows";
}

/** The visitor's system, and for a Mac which chip when the browser says (Chromium does; Safari and Firefox do not). */
function useVisitor(): { platform: Platform; chip: MacChip; known: boolean } {
  const [visitor, setVisitor] = useState<{ platform: Platform; chip: MacChip; known: boolean }>({ platform: "windows", chip: "arm", known: false });
  useEffect(() => {
    // The server does not know who is asking; the offer changes once the page is in the browser.
    const platform = platformOf(navigator.userAgent);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVisitor({ platform, chip: "arm", known: true });
    const data = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(hints: string[]): Promise<{ architecture?: string }> } }).userAgentData;
    if (platform === "mac" && data) {
      void data
        .getHighEntropyValues(["architecture"])
        .then((values) => {
          if (values.architecture === "x86") setVisitor({ platform, chip: "intel", known: true });
        })
        .catch(() => undefined);
    }
  }, []);
  return visitor;
}

const OFFER: Record<Platform, { label: string; id: (chip: MacChip) => DownloadId; detail: (chip: MacChip) => string }> = {
  windows: { label: "Windows", id: () => "windows", detail: () => "Windows 10 and 11, 64-bit" },
  mac: { label: "macOS", id: (chip) => (chip === "intel" ? "mac-x64" : "mac-arm64"), detail: (chip) => (chip === "intel" ? "Intel" : "Apple silicon") },
  linux: { label: "Linux", id: () => "deb", detail: () => "Debian and Ubuntu" },
};

// ---- copy -------------------------------------------------------------------------------------------------------------------------------

function CopyButton({ text, className }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={copied ? "Copied" : "Copy the command"}
      className={cn("shrink-0 rounded-md p-2 text-white/60 transition-colors hover:bg-white/10 hover:text-white", FOCUS, className)}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
    </button>
  );
}

// ---- hero -----------------------------------------------------------------------------------------------------------------------------

export function DownloadHero({ downloads, releasesPage }: { downloads: Downloads; releasesPage: string }) {
  const { platform, chip, known } = useVisitor();
  const id = OFFER[platform].id(chip);
  const file = downloads[id];

  return (
    <div className="flex flex-col items-center">
      {file ? (
        <a
          href={`/api/downloads/${id}`}
          rel="nofollow"
          className={cn(
            "landing-brand group inline-flex items-center gap-3 rounded-2xl px-8 py-4 text-lg font-semibold text-primary-foreground transition-[transform,box-shadow,opacity] duration-200",
            "shadow-[0_10px_30px_hsl(var(--primary)/0.35)] hover:-translate-y-0.5 hover:shadow-[0_16px_40px_hsl(var(--primary)/0.45)]",
            known ? "opacity-100" : "opacity-90",
            FOCUS,
          )}
        >
          <PlatformIcon platform={platform} className="h-5 w-5" />
          Download for {OFFER[platform].label}
          <DownloadIcon className="h-5 w-5 opacity-80 transition-transform group-hover:translate-y-0.5" aria-hidden="true" />
        </a>
      ) : (
        <a href={releasesPage} target="_blank" rel="noopener" className={cn("landing-brand inline-flex items-center gap-2 rounded-2xl px-8 py-4 text-lg font-semibold text-primary-foreground", FOCUS)}>
          See the releases on GitHub
        </a>
      )}
      {file && (
        <p className="mt-4 text-sm text-muted-foreground">
          {OFFER[platform].detail(chip)} · {file.name.endsWith(".pkg.tar.zst") ? ".pkg.tar.zst" : file.name.slice(file.name.lastIndexOf("."))} · {megabytes(file.size)}
          {platform === "mac" && (
            <>
              {" · "}
              <a className="text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground" href={`/api/downloads/${chip === "intel" ? "mac-arm64" : "mac-x64"}`} rel="nofollow">
                {chip === "intel" ? "Apple silicon?" : "Intel Mac?"}
              </a>
            </>
          )}
          {" · "}
          <a className="text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground" href="#platforms">
            Other platforms
          </a>
        </p>
      )}
    </div>
  );
}

// ---- install command ------------------------------------------------------------------------------------------------------------------

const COMMANDS: Record<"unix" | "windows", { label: string; prompt: string; command: string; note: string }> = {
  unix: {
    label: "macOS and Linux",
    prompt: "$",
    command: "curl -fsSL https://dlway.org/install.sh | sh",
    note: "Picks the right build for your system and installs it. On a Mac it also clears the first-launch warning.",
  },
  windows: {
    label: "Windows",
    prompt: "PS>",
    command: "irm https://dlway.org/install.ps1 | iex",
    note: "Run in PowerShell. Installs for your user only, no administrator rights needed.",
  },
};

export function InstallCommand() {
  const { platform, known } = useVisitor();
  const [tab, setTab] = useState<"unix" | "windows">("unix");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (known) setTab(platform === "windows" ? "windows" : "unix");
  }, [known, platform]);
  const current = COMMANDS[tab];

  return (
    <div className="w-full max-w-2xl">
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0d0c12] text-left shadow-[0_20px_60px_rgba(0,0,0,0.25)]">
        <div className="flex items-center gap-1 border-b border-white/10 px-3 pt-2" role="tablist" aria-label="Your system">
          {(Object.keys(COMMANDS) as (keyof typeof COMMANDS)[]).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn(
                "-mb-px border-b-2 px-3 py-2 text-xs font-medium transition-colors",
                tab === key ? "border-[#B84AEB] text-white" : "border-transparent text-white/50 hover:text-white/80",
                FOCUS,
              )}
            >
              {COMMANDS[key].label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 py-3 pl-5 pr-2 font-mono text-[13.5px] text-white/90">
          <span aria-hidden="true" className="select-none text-[#C49BFF]">{current.prompt}</span>
          <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap py-1">{current.command}</code>
          <CopyButton text={current.command} />
        </div>
      </div>
      <p className="mt-3 text-center text-xs text-muted-foreground">
        {current.note}{" "}
        <a className="underline decoration-border underline-offset-4 hover:text-foreground" href={tab === "unix" ? "/install.sh" : "/install.ps1"} target="_blank" rel="noopener">
          Read the script
        </a>
      </p>
    </div>
  );
}

// ---- platform columns -----------------------------------------------------------------------------------------------------------------

interface Row {
  id: DownloadId;
  title: string;
  detail: string;
  icon?: string;
}

const COLUMNS: { platform: Platform; title: string; requirement: string; rows: Row[] }[] = [
  {
    platform: "windows",
    title: "Windows",
    requirement: "Windows 10 or 11, 64-bit",
    rows: [{ id: "windows", title: "Installer", detail: "For your user, no admin rights" }],
  },
  {
    platform: "mac",
    title: "macOS",
    requirement: "macOS 11 Big Sur or later",
    rows: [
      { id: "mac-arm64", title: "Apple silicon", detail: "M1 and newer" },
      { id: "mac-x64", title: "Intel", detail: "Intel processors" },
    ],
  },
  {
    platform: "linux",
    title: "Linux",
    requirement: "x86_64, with WebKitGTK 4.1",
    rows: [
      { id: "deb", title: "Debian, Ubuntu", detail: ".deb · Ubuntu 22.04, Debian 12 or later", icon: siDebian.path },
      { id: "rpm", title: "Fedora, RHEL, openSUSE", detail: ".rpm", icon: siFedora.path },
      { id: "arch", title: "Arch, Manjaro", detail: "pacman package", icon: siArchlinux.path },
      { id: "appimage", title: "AppImage", detail: "Any distribution, updates itself" },
    ],
  },
];

export function PlatformColumns({ downloads }: { downloads: Downloads }) {
  const { platform, known } = useVisitor();
  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
      {COLUMNS.map((col) => {
        const mine = known && col.platform === platform;
        return (
          <section
            key={col.platform}
            aria-labelledby={`col-${col.platform}`}
            className={cn("flex min-w-0 flex-col rounded-2xl border bg-card p-5 sm:p-6 transition-colors", mine ? "border-primary/50 shadow-[0_0_0_1px_hsl(var(--primary)/0.25),0_12px_40px_hsl(var(--primary)/0.12)]" : "border-border")}
          >
            <div className="mb-5 flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-foreground/[0.06]">
                <PlatformIcon platform={col.platform} className="h-5 w-5" />
              </span>
              <div>
                <h3 id={`col-${col.platform}`} className="font-display text-lg font-semibold leading-tight">
                  {col.title}
                  {mine && <span className="ml-2 align-[3px] text-[11px] font-semibold text-primary">Your system</span>}
                </h3>
                <p className="text-xs text-muted-foreground">{col.requirement}</p>
              </div>
            </div>
            <ul className="flex flex-1 flex-col gap-2">
              {col.rows.map((row) => {
                const file = downloads[row.id];
                return (
                  <li key={row.id}>
                    {file ? (
                      <a
                        href={`/api/downloads/${row.id}`}
                        rel="nofollow"
                        aria-label={`Download DLWAY for ${col.title}, ${row.title}`}
                        className={cn("group flex items-center gap-3 rounded-xl border border-transparent px-3 py-2.5 transition-colors hover:border-border hover:bg-foreground/[0.04]", FOCUS)}
                      >
                        {row.icon ? <BrandIcon path={row.icon} className="h-4 w-4 shrink-0 text-muted-foreground" /> : <Package className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium">{row.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">{row.detail}</span>
                        </span>
                        <span className="font-mono text-xs text-muted-foreground">{megabytes(file.size)}</span>
                        <DownloadIcon className="h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" aria-hidden="true" />
                      </a>
                    ) : (
                      <span className="flex items-center gap-3 px-3 py-2.5 text-sm text-muted-foreground">
                        <Package className="h-4 w-4" aria-hidden="true" />
                        {row.title}: not in this release
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

// ---- checksums ------------------------------------------------------------------------------------------------------------------------

export function Checksums({ downloads }: { downloads: Downloads }) {
  const files = COLUMNS.flatMap((c) => c.rows).map((r) => downloads[r.id]).filter((d): d is Download => Boolean(d?.digest));
  if (files.length === 0) return null;
  return (
    <details className="group">
      <summary className={cn("inline-flex cursor-pointer list-none items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden", FOCUS)}>
        <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden="true" />
        SHA-256 checksums
      </summary>
      <dl className="mt-4 space-y-3 rounded-2xl border border-border bg-card p-5 font-mono text-[12px]">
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

