"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Navbar } from "@/components/layout/Navbar";
import { ArrowLeft, Compass } from "lucide-react";

const NotFound = () => {
  const pathname = usePathname();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", pathname);
  }, [pathname]);

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="relative flex min-h-screen items-center justify-center px-6 overflow-hidden">
        <div className="absolute inset-0 bg-grid bg-grid-fade pointer-events-none" aria-hidden="true" />
        <div className="relative text-center max-w-md">
          <div className="inline-flex h-14 w-14 items-center justify-center rounded-xl bg-primary/10 mb-8">
            <Compass className="h-7 w-7 text-primary" />
          </div>
          <p className="font-display text-7xl font-bold gradient-text mb-4">404</p>
          <h1 className="font-display text-2xl font-bold tracking-tight mb-3">
            This way leads nowhere
          </h1>
          <p className="text-muted-foreground mb-8 leading-relaxed">
            The page you're looking for doesn't exist or has been moved.
            Let's get you back on the right path.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link href="/">
              <Button className="gap-2">
                <ArrowLeft className="h-4 w-4" /> Back to home
              </Button>
            </Link>
            <Link href="/studio">
              <Button variant="outline">Open the Studio</Button>
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
};

export default NotFound;