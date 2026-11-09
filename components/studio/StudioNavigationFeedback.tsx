"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { StudioLoading } from "./StudioLoading";
import { Button } from "@/components/ui/button";

/** A route fallback cannot render until the server answers, especially during first compilation. */
export function StudioNavigationFeedback() {
  const pathname = usePathname();
  const [pendingFrom, setPendingFrom] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const pending = pendingFrom !== null && pendingFrom === pathname;
  if (pendingFrom !== null && pendingFrom !== pathname) setPendingFrom(null);

  useEffect(() => {
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element).closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement) || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const destination = new URL(anchor.href, window.location.href);
      if (destination.origin !== window.location.origin || !/^\/studio(?:\/|$)/.test(destination.pathname) || destination.pathname === pathname) return;
      setSlow(false);
      setPendingFrom(pathname);
    };
    // Observe the click before Link starts a transition or the server begins compiling.
    const capture = (event: MouseEvent) => click(event);
    document.addEventListener("click", capture, true);
    return () => document.removeEventListener("click", capture, true);
  }, [pathname]);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => setSlow(true), 12_000);
    return () => window.clearTimeout(timer);
  }, [pending, slow]);

  if (!pending) return null;
  return <div className="fixed inset-0 z-[100] overflow-y-auto" aria-busy="true">
    <StudioLoading title={slow ? "Studio is taking a little longer" : "Opening Studio"} description={slow ? "The server may still be preparing the workspace, or your connection may be slow. You can keep waiting or try again." : "Loading your workspace. The first visit may take a moment while Studio prepares."}>
      {slow && <><Button asChild><Link href="/studio" onClick={() => setSlow(false)}>Try again</Link></Button><Button variant="outline" onClick={() => setPendingFrom(null)}>Dismiss</Button></>}
    </StudioLoading>
  </div>;
}
