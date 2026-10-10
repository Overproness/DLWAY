"use client";

import { useEffect } from "react";
import Link from "next/link";
import posthog from "posthog-js";
import { Button } from "@/components/ui/button";
import { Navbar } from "@/components/layout/Navbar";
import { AlertTriangle, ArrowLeft, RotateCcw } from "lucide-react";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    posthog.captureException(error);
    console.error("Runtime error:", error);
  }, [error]);

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <div className="relative flex min-h-screen items-center justify-center px-6">
        <div className="text-center max-w-md">
          <div className="inline-flex h-14 w-14 items-center justify-center rounded-xl bg-destructive/10 mb-8">
            <AlertTriangle className="h-7 w-7 text-destructive" />
          </div>
          <p className="font-display text-7xl font-bold gradient-text mb-4">500</p>
          <h1 className="font-display text-2xl font-bold tracking-tight mb-3">
            Something went wrong
          </h1>
          <p className="text-muted-foreground mb-8 leading-relaxed">
            An unexpected error occurred. You can try again or go back home.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Button className="gap-2" onClick={reset}>
              <RotateCcw className="h-4 w-4" /> Try again
            </Button>
            <Link href="/">
              <Button variant="outline" className="gap-2">
                <ArrowLeft className="h-4 w-4" /> Back to home
              </Button>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}