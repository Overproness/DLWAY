"use client";

import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
import { useAccountStore } from "@/lib/account-store";
import { StudioLoading } from "@/components/studio/StudioLoading";
import { Button } from "@/components/ui/button";
import { disableSiteWorker, syncSiteWorker } from "@/lib/net/serviceWorker";

/** Never mount project runners or settings until the client session is verified, or, with no connection at all and opening without
 *  one switched on, until this browser is known to have been signed in to the account recently (lib/offlineSession.ts). */
export function StudioAuthGate({ children }: { children: React.ReactNode }) {
  const status = useAccountStore((s) => s.sessionStatus);
  const [verified, setVerified] = useState(false);
  if ((status === "authenticated" || status === "offline") && !verified) setVerified(true);
  const retry = useAccountStore((s) => s.rehydrate);
  useEffect(() => {
    if (status === "unauthenticated") window.location.replace("/login");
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
  const allowed = status === "authenticated" || status === "offline";
  return (
    <>
    {status === "offline" && <OfflineBanner />}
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
