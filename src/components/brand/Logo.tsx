import { cn } from "@/lib/utils";

/**
 * DLWAY brand mark — a "W" stroke that doubles as a gradient-descent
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
        <linearGradient id="dlway-mark-gradient" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#6C47FF" />
          <stop offset="1" stopColor="#C84BE7" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#dlway-mark-gradient)" />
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
        <span
          className={cn(
            "font-display text-lg font-bold tracking-[0.08em] text-foreground leading-none",
            wordClassName
          )}
        >
          DLWAY
        </span>
      )}
    </span>
  );
}
