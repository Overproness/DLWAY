import { cn } from "@/lib/utils";

/**
 * DLWΛY brand mark — a "W" stroke that doubles as a gradient-descent
 * trajectory, set on an iris→orchid gradient tile.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("h-8 w-8", className)}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="DLWΛY-mark-gradient" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#6C47FF" />
          <stop offset="1" stopColor="#C84BE7" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#DLWΛY-mark-gradient)" />
      <path
        d="M8.5 11L12.25 21L16 13.5L19.75 21L23.5 11"
        stroke="white"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * The Λ in the wordmark, drawn rather than typeset. Space Grotesk (the display face) has no Greek
 * glyphs, so a typed "Λ" is borrowed from whatever system font the browser falls back to, which
 * has a taller cap height than Space Grotesk and sticks out above its neighbours. Space Grotesk's
 * capitals are 0.7em tall; this is sized to match, and follows the surrounding colour and weight.
 */
export function LambdaGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 66 70"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("inline-block h-[0.7em] w-[0.66em] mr-[0.08em] align-baseline", className)}
      aria-hidden="true"
    >
      <path d="M0 70L24 0H42L66 70H48L33 26.2L18 70Z" />
    </svg>
  );
}

/** The wordmark with the drawn Λ. Reads as "DLWAY" to assistive tech and search engines. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={className}>
      <span className="sr-only">DLWAY</span>
      <span aria-hidden="true">
        DLW
        <LambdaGlyph />
        Y
      </span>
    </span>
  );
}

interface LogoProps {
  className?: string;
  markClassName?: string;
  wordClassName?: string;
  /** Hide the wordmark and render only the tile */
  markOnly?: boolean;
}

export function Logo({ className, markClassName, wordClassName, markOnly = false }: LogoProps) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark className={markClassName} />
      {!markOnly && (
        <Wordmark
          className={cn(
            "font-display text-lg font-bold tracking-[0.08em] text-foreground leading-none",
            wordClassName
          )}
        />
      )}
    </span>
  );
}
