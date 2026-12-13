import { LogoMark } from "@/components/brand/Logo";
import { cn } from "@/lib/utils";
import { SlowConnectionHint } from "./SlowConnectionHint";

/** CSS keeps the mechanism moving while workspace JavaScript is busy. */
export function StudioLoader({ paused = false }: { paused?: boolean }) {
  return (
    <div className={cn("studio-loader", paused && "studio-loader-paused")} aria-hidden="true">
      <div className="studio-loader-track" />
      <div className="studio-loader-rotor"><span /><span /><span /></div>
      <div className="studio-loader-core"><LogoMark className="h-7 w-7" /></div>
    </div>
  );
}

export function StudioLoading({ title = "Opening Studio", description = "Preparing your workspace. This can take a moment on the first visit.", paused = false, compact = false, children }: {
  title?: string;
  description?: string;
  paused?: boolean;
  compact?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn("grid w-full place-items-center bg-background text-foreground", compact ? "h-full min-h-60" : "min-h-dvh")}>
      <div className="flex w-full max-w-md flex-col items-center px-6 py-12 text-center">
        <StudioLoader paused={paused} />
        <div role="status" aria-live="polite" className="mt-7 space-y-2">
          <h1 className={cn("font-display font-semibold tracking-tight", compact ? "text-lg" : "text-2xl")}>{title}</h1>
          <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">{description}</p>
        </div>
        {!compact && <SlowConnectionHint />}
        {children && <div className="mt-6 flex flex-wrap justify-center gap-3">{children}</div>}
      </div>
    </div>
  );
}
