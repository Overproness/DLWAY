"use client";

import { useEffect, useState } from "react";

/** The number of visits with something in the last five minutes, refreshed every half minute. */
export function LiveNow({ initial }: { initial: number }) {
  const [live, setLive] = useState(initial);
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const res = await fetch("/api/admin/analytics/live", { cache: "no-store", credentials: "same-origin" });
        if (res.ok && alive) setLive(((await res.json()) as { live: number }).live);
      } catch {
        /* the number stays as it was */
      }
    };
    const timer = setInterval(poll, 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  return <span aria-live="polite">{live.toLocaleString()}</span>;
}
