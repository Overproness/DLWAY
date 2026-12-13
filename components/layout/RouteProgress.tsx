"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

/**
 * A thin bar at the top of the page while a link to another page of the site is loading, so a slow connection never looks like a
 * click that did nothing. After a few seconds it also says it is still loading. Links into the Studio have their own full-screen
 * feedback (StudioNavigationFeedback), so they are left to it.
 */
export function RouteProgress() {
  const pathname = usePathname();
  const [state, setState] = useState<{ from: string; started: number } | null>(null);
  const [done, setDone] = useState(false);
  const [slow, setSlow] = useState(false);
  const hide = useRef<number | null>(null);

  // The page changed: finish the bar.
  if (state && state.from !== pathname && !done) setDone(true);

  useEffect(() => {
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element).closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement) || (anchor.target && anchor.target !== "_self") || anchor.hasAttribute("download")) return;
      const to = new URL(anchor.href, window.location.href);
      if (to.origin !== window.location.origin || to.pathname === window.location.pathname) return;
      if (/^\/(studio|api|go)(\/|$)/.test(to.pathname)) return;
      if (hide.current) window.clearTimeout(hide.current);
      setDone(false);
      setSlow(false);
      setState({ from: window.location.pathname, started: Date.now() });
    };
    document.addEventListener("click", click, true);
    return () => document.removeEventListener("click", click, true);
  }, []);

  useEffect(() => {
    if (!state || done) return;
    const slowTimer = window.setTimeout(() => setSlow(true), 4000);
    // Never stays up for good: a navigation that failed or was abandoned lets it go.
    const giveUp = window.setTimeout(() => setDone(true), 30_000);
    return () => { window.clearTimeout(slowTimer); window.clearTimeout(giveUp); };
  }, [state, done]);

  useEffect(() => {
    if (!done) return;
    hide.current = window.setTimeout(() => { setState(null); setDone(false); setSlow(false); }, 400);
    return () => { if (hide.current) window.clearTimeout(hide.current); };
  }, [done]);

  if (!state) return null;
  return (
    <>
      <div className={done ? "route-progress route-progress-done" : "route-progress"} role="progressbar" aria-label="Loading the page" aria-busy={!done} />
      {slow && !done && (
        <div role="status" aria-live="polite" className="fixed left-1/2 top-3 z-[110] -translate-x-1/2 rounded-full border border-border bg-card/95 px-4 py-1.5 text-xs text-muted-foreground shadow-md backdrop-blur">
          Still loading… your connection seems slow.
        </div>
      )}
    </>
  );
}
