"use client";

import { useEffect, useState } from "react";
import { isSlowConnection } from "@/lib/net/connection";

/** On a slow connection (or when loading simply takes a while), says why the Studio is still loading and that it only happens once. */
export function SlowConnectionHint({ afterMs = 8000 }: { afterMs?: number }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isSlowConnection()) setShow(true);
    const timer = window.setTimeout(() => setShow(true), afterMs);
    return () => window.clearTimeout(timer);
  }, [afterMs]);
  if (!show) return null;
  return (
    <p className="mt-4 max-w-sm text-xs leading-relaxed text-muted-foreground">
      Your connection looks slow. The first visit downloads the Studio; after that it opens from this device, even without a connection.
    </p>
  );
}
