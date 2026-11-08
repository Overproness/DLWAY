"use client";

import { useEffect, useState } from "react";
import { useAccountStore } from "@/lib/account-store";

/** Never mount project runners or settings until the client session is verified. */
export function StudioAuthGate({ children }: { children: React.ReactNode }) {
  const status = useAccountStore((s) => s.sessionStatus);
  const [verified, setVerified] = useState(false);
  const retry = useAccountStore((s) => s.rehydrate);
  useEffect(() => {
    if (status === "authenticated") setVerified(true);
    if (status === "unauthenticated") window.location.replace("/login");
  }, [status]);
  const allowed = status === "authenticated";
  return (
    <>
    {(allowed || (verified && status !== "unauthenticated")) && <div hidden={!allowed}>{children}</div>}
    {!allowed && <main className="min-h-screen grid place-items-center bg-background text-foreground">
      <div className="max-w-sm p-6 text-center space-y-4" role="status">
        <h1 className="text-xl font-semibold">{status === "unavailable" ? "Connection interrupted" : "Verifying your session…"}</h1>
        <p className="text-sm text-muted-foreground">{status === "unavailable" ? "Your session could not be verified. We’ll retry automatically when your connection returns." : "Please wait while we securely open your workspace."}</p>
        {status === "unavailable" && <button className="rounded-md border px-4 py-2" onClick={() => void retry()}>Retry now</button>}
      </div>
    </main>}
    </>
  );
}
