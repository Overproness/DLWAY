"use client";

import { useEffect, useState } from "react";
import { useAccountStore } from "@/lib/account-store";
import { StudioLoading } from "@/components/studio/StudioLoading";
import { Button } from "@/components/ui/button";

/** Never mount project runners or settings until the client session is verified. */
export function StudioAuthGate({ children }: { children: React.ReactNode }) {
  const status = useAccountStore((s) => s.sessionStatus);
  const [verified, setVerified] = useState(false);
  if (status === "authenticated" && !verified) setVerified(true);
  const retry = useAccountStore((s) => s.rehydrate);
  useEffect(() => {
    if (status === "unauthenticated") window.location.replace("/login");
  }, [status]);
  const allowed = status === "authenticated";
  return (
    <>
    {(allowed || (verified && status !== "unauthenticated")) && <div hidden={!allowed}>{children}</div>}
    {!allowed && <main aria-busy={status !== "unavailable"}>
      <StudioLoading paused={status === "unavailable"} title={status === "unavailable" ? "Connection interrupted" : status === "unauthenticated" ? "Opening sign in" : "Verifying your session"} description={status === "unavailable" ? "Your session could not be verified. We’ll retry automatically when your connection returns." : "Checking your secure connection before opening your workspace."}>
        {status === "unavailable" && <Button variant="outline" onClick={() => void retry()}>Retry now</Button>}
      </StudioLoading>
    </main>}
    </>
  );
}
