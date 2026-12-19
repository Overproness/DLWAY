"use client";

import { useEffect, useState } from "react";
import { Sparkles, WifiOff } from "lucide-react";
import { useAccountStore } from "@/lib/account-store";
import { StudioLoading } from "@/components/studio/StudioLoading";
import { Button } from "@/components/ui/button";
import { disableSiteWorker, syncSiteWorker } from "@/lib/net/serviceWorker";
import { installGuestFetchGuard } from "@/lib/guestFetchGuard";
import { GUEST_LIMITS } from "@/lib/guest";
import { track } from "@/lib/analytics/track";

/** Never mount project runners or settings until the client session is verified, or, with no connection at all and opening without
 *  one switched on, until this browser is known to have been signed in to the account recently (lib/offlineSession.ts). */
export function StudioAuthGate({ children }: { children: React.ReactNode }) {
  const status = useAccountStore((s) => s.sessionStatus);
  const [verified, setVerified] = useState(false);
  if ((status === "authenticated" || status === "offline" || status === "guest") && !verified) setVerified(true);
  const retry = useAccountStore((s) => s.rehydrate);
  useEffect(() => {
    if (status === "unauthenticated") window.location.replace("/login");
    // A guest's requests to DLWAY's server routes are answered in the page with a sign-up note (lib/guestFetchGuard.ts).
    if (status === "guest") installGuestFetchGuard();
  }, [status]);
  // The site's service worker (public/sw.js) keeps the Studio for opening without a connection only when that is switched on in Settings
  // > Compute; this puts it in the state chosen. ?sw=off removes every DLWAY worker and what it kept.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("sw") === "off") {
      void disableSiteWorker().then(() => {
        url.searchParams.delete("sw");
        window.location.replace(url.pathname + url.search + url.hash);
      });
      return;
    }
    void syncSiteWorker();
  }, []);
  const allowed = status === "authenticated" || status === "offline" || status === "guest";
  return (
    <>
    {status === "offline" && <OfflineBanner />}
    {status === "guest" && <GuestBadge />}
    {(allowed || (verified && status !== "unauthenticated")) && <div hidden={!allowed}>{children}</div>}
    {!allowed && <main aria-busy={status !== "unavailable"}>
      <StudioLoading paused={status === "unavailable"} title={status === "unavailable" ? "Connection interrupted" : status === "unauthenticated" ? "Opening sign in" : "Verifying your session"} description={status === "unavailable" ? "Your session could not be verified. We’ll retry automatically when your connection returns." : "Checking your secure connection before opening your workspace."}>
        {status === "unavailable" && <Button variant="outline" onClick={() => void retry()}>Retry now</Button>}
      </StudioLoading>
    </main>}
    </>
  );
}

function OfflineBanner() {
  return (
    <div role="status" className="fixed inset-x-0 top-0 z-[100] flex items-center justify-center gap-2 bg-amber-500/95 px-3 py-1 text-xs font-medium text-black">
      <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>You&apos;re offline. Projects on this device keep working; AI, Kaggle, databases and other online features wait until you reconnect.</span>
    </div>
  );
}

/** Trying the Studio without an account (/try): a small note at the bottom, out of the way of the Studio's own bars. */
function GuestBadge() {
  // Counted once per browser: how many people a shared link brings into the Studio.
  useEffect(() => {
    try {
      if (localStorage.getItem("dlway.trial.started")) return;
      localStorage.setItem("dlway.trial.started", String(Date.now()));
    } catch {
      return;
    }
    track("trial_started", { module: "projects" });
  }, []);
  return (
    <div role="status" className="fixed bottom-3 left-1/2 z-[100] flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-border bg-background/95 py-1 pl-3 pr-1 text-xs shadow-lg backdrop-blur">
      <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
      <span className="text-muted-foreground">
        <span className="font-medium text-foreground">Trial</span> · work stays in this browser · files up to {Math.round(GUEST_LIMITS.maxUploadBytes / 1024 / 1024)} MB · no AI or imports
      </span>
      <a href="/signup?from=trial" className="rounded-full bg-primary px-3 py-1 font-medium text-primary-foreground hover:bg-primary/90">
        Sign up free
      </a>
    </div>
  );
}
