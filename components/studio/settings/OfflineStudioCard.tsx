"use client";
// "Open the Studio without a connection" (trust_and_gpu_plan.md, W4): off by default. Switched on, this browser keeps a copy of the
// Studio's own files (public/sw.js) and remembers the signed-in account for a week (lib/offlineSession.ts), so the Studio opens with no
// connection on this device's projects. Switched off, both are removed and the Studio needs a connection to open, as before.

import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { useAccountStore } from "@/lib/account-store";
import { offlineStudioChosen, rememberVerifiedSession, setOfflineStudioChosen, subscribeOfflineStudioChoice } from "@/lib/offlineSession";
import { offlineStudioAvailable, syncSiteWorker } from "@/lib/net/serviceWorker";

export function OfflineStudioCard() {
  const on = useSyncExternalStore(subscribeOfflineStudioChoice, offlineStudioChosen, () => false);
  const [busy, setBusy] = useState(false);
  const available = offlineStudioAvailable();

  const change = async (next: boolean) => {
    setBusy(true);
    try {
      setOfflineStudioChosen(next);
      // The account this browser is signed in to now is the one it may open as without a connection.
      const { user, sessionStatus } = useAccountStore.getState();
      if (next && user && sessionStatus === "authenticated") rememberVerifiedSession(user);
      await syncSiteWorker();
      toast.success(next ? "The Studio will open on this device without a connection." : "The Studio needs a connection to open again; the offline copy was removed.");
    } catch {
      toast.error("This browser could not change that. Try again, or reload the page.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card id="offline-studio" className="scroll-mt-4 p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold">Open the Studio without a connection</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Off by default. Switched on, this browser keeps a copy of the Studio&apos;s own files (its pages, scripts and libraries, not your data),
            so once you have opened it with a connection it also opens without one. Your projects, datasets and model training keep working;
            AI, Kaggle, databases and other online features wait until you reconnect. So that it opens as you, your account&apos;s name and email
            are kept in this browser for a week after your sign-in was last confirmed. Switching it off removes both.
          </p>
          {!available && <p className="mt-2 text-xs text-muted-foreground">Not available on a development server: its files change under the same names, so a kept copy would go stale.</p>}
          <p className="mt-2 text-xs text-muted-foreground">Python works without a connection once you choose Keep for offline use in a code step.</p>
        </div>
        <Switch aria-label="Open the Studio without a connection" checked={on} disabled={busy || !available} onCheckedChange={(next) => void change(next)} />
      </div>
    </Card>
  );
}
