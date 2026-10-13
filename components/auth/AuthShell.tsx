import { type ReactNode } from "react";
import Link from "next/link";
import { Logo, LogoMark } from "@/components/brand/Logo";
import { Check } from "lucide-react";

const highlights = [
  "Full Python + TensorFlow.js runtimes, zero installs",
  "GPU-accelerated training via WebGL & WebGPU",
  "Your code and data stay on your machine",
];

/**
 * Shared two-panel layout for auth pages: form on the left,
 * brand panel on the right (hidden below lg).
 */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background flex">
      {/* Form panel */}
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="w-full max-w-md">
          <Link href="/" aria-label="DLWAY home" className="inline-block mb-10">
            <Logo />
          </Link>
          {children}
        </div>
      </div>

      {/* Brand panel */}
      <div className="hidden lg:flex flex-1 relative overflow-hidden border-l border-border bg-muted/30 items-center justify-center p-12">
        <div className="absolute inset-0 gradient-brand opacity-[0.06]" aria-hidden="true" />
        <div className="absolute inset-0 bg-grid bg-grid-fade" aria-hidden="true" />
        <div className="relative max-w-sm">
          <LogoMark className="h-12 w-12 mb-8" />
          <p className="font-display text-2xl font-bold tracking-tight mb-3 leading-snug">
            Deep learning, your way.
          </p>
          <p className="text-muted-foreground mb-8 leading-relaxed">
            The professional ML workspace that runs entirely in your browser.
          </p>
          <ul className="space-y-3">
            {highlights.map((h) => (
              <li key={h} className="flex items-start gap-3 text-sm text-muted-foreground">
                <span className="h-5 w-5 rounded-full bg-primary/10 flex items-center justify-center shrink-0 mt-0.5">
                  <Check className="h-3 w-3 text-primary" />
                </span>
                {h}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}