import Image from "next/image";
import { cn } from "@/lib/utils";

/** Use the favicon artwork as the shared app mark so every surface stays consistent. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <Image
      src="/icon.svg"
      alt=""
      aria-hidden="true"
      width={32}
      height={32}
      unoptimized
      loading="eager"
      className={cn("h-8 w-8", className)}
    />
  );
}

/** The name, typed. The name is spelled DLWAY wherever it is written, so that is what search engines and readers see. */
export function Wordmark({ className }: { className?: string }) {
  return <span className={className}>DLWAY</span>;
}

// The logo's artwork is 410.64 by 101.77. It comes in two files, drawn for the two backgrounds:
// the dark one for a light page, the white one for a dark page.
const LOGO_RATIO = 410.64 / 101.77;
const LOGO_HEIGHT = 32;

interface LogoProps {
  className?: string;
  /** Sizes the artwork. It is as tall as the old mark was, and as wide as its shape makes it. */
  imgClassName?: string;
}

/**
 * The DLWAY logo: the wordmark, drawn, in its own colours. Both files are in the page and the theme
 * picks one (the `.dark` class, as everything else follows it; see .brand-logo in globals.css), so
 * switching theme never waits on a download. Only one has alt text, so it is named once.
 */
export function Logo({ className, imgClassName }: LogoProps) {
  const size = { width: Math.round(LOGO_HEIGHT * LOGO_RATIO), height: LOGO_HEIGHT, unoptimized: true, loading: "eager" } as const;
  return (
    <span className={cn("inline-flex items-center", className)}>
      <Image src="/brand/dlway-logo-black.svg" alt="DLWAY" {...size} className={cn("brand-logo brand-logo-for-light h-8 w-auto", imgClassName)} />
      <Image src="/brand/dlway-logo-white.svg" alt="" aria-hidden="true" {...size} className={cn("brand-logo brand-logo-for-dark h-8 w-auto", imgClassName)} />
    </span>
  );
}
