"use client";

import { useEffect, useState } from "react";
import { isSlowConnection } from "@/lib/net/connection";

/** Under a loading screen: after a few seconds (at once when the browser reports a slow connection) it says the page is still on its way. */
export function StillLoading({ afterMs = 3500 }: { afterMs?: number }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isSlowConnection()) setShow(true);
    const timer = window.setTimeout(() => setShow(true), afterMs);
    return () => window.clearTimeout(timer);
  }, [afterMs]);
  if (!show) return null;
  return <p className="mt-2 max-w-xs text-xs leading-relaxed text-muted-foreground">Still loading. Your connection seems slow; the page will appear as soon as it arrives.</p>;
}
