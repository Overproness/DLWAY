"use client";
// "Open the Studio without a connection" (trust_and_gpu_plan.md, W4): off by default. Switched on, this browser keeps a copy of the
// Studio's own files (public/sw.js) and remembers the signed-in account for a week (lib/offlineSession.ts), so the Studio opens with no
// connection on this device's projects. Switched off, both are removed and the Studio needs a connection to open, as before.

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { keepEverything, offlineKept, offlineList, type OfflineList, type OfflineProgress } from "@/lib/net/offlineEverything";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { useAccountStore } from "@/lib/account-store";
import { offlineStudioChosen, rememberVerifiedSession, setOfflineStudioChosen, subscribeOfflineStudioChoice } from "@/lib/offlineSession";
import { offlineStudioAvailable, registerSiteWorker, syncSiteWorker } from "@/lib/net/serviceWorker";

const mb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6)).toLocaleString()} MB`;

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
      {available && <DownloadEverything on={on} onTurnOn={() => change(true)} />}
    </Card>
  );
}

/** Keeps every module, engine and library in this browser at once, so the whole Studio works with no connection (a demo, a train, a
 *  flaky network), not only the screens opened since keeping was switched on. */
function DownloadEverything({ on, onTurnOn }: { on: boolean; onTurnOn: () => Promise<void> }) {
  const [list, setList] = useState<OfflineList | null | undefined>(undefined);
  const [kept, setKept] = useState<{ files: number; bytes: number } | null>(null);
  const [progress, setProgress] = useState<OfflineProgress | null>(null);
  const stop = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const found = await offlineList();
      if (!alive) return;
      setList(found);
      if (found) setKept(await offlineKept(found));
    })();
    return () => {
      alive = false;
      stop.current?.abort();
    };
  }, []);

  if (list === undefined) return null;
  if (list === null) return <p className="mt-4 text-xs text-muted-foreground">Downloading everything is offered on the published site, not on a development server.</p>;

  const wanted = list.files.length;
  const complete = kept !== null && kept.files >= wanted;
  const running = progress !== null;

  const start = async () => {
    const controller = new AbortController();
    stop.current = controller;
    setProgress({ done: 0, total: wanted, bytes: 0, totalBytes: list.bytes });
    try {
      if (!on) await onTurnOn();
      await registerSiteWorker();
      await keepEverything(list, setProgress, controller.signal);
      setKept(await offlineKept(list));
      toast.success("Everything is kept in this browser. The Studio and all its modules now work without a connection.");
    } catch (error) {
      if ((error as { name?: string })?.name !== "AbortError") toast.error("Not everything could be downloaded", { description: error instanceof Error ? error.message : String(error) });
      setKept(await offlineKept(list));
    } finally {
      stop.current = null;
      setProgress(null);
    }
  };

  return (
    <div className="mt-4 rounded-lg border border-border/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Download everything for offline use</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Every module, the data engine, the code editor, model training and Python&apos;s runtime, about {mb(list.bytes)}, so nothing needs the
            network later: useful before a demo or on an unreliable connection. Python packages are kept as your code first uses them.
          </p>
          {kept && !running && (
            <p className="mt-1.5 text-xs">
              {complete ? <span className="text-success">All kept on this device ({mb(kept.bytes)}).</span> : kept.files > 0 ? `${mb(kept.bytes)} of ${mb(list.bytes)} kept so far.` : "Nothing kept yet."}
            </p>
          )}
        </div>
        {running ? (
          <Button size="sm" variant="outline" onClick={() => stop.current?.abort()}>Stop</Button>
        ) : (
          <Button size="sm" variant={complete ? "outline" : "default"} onClick={() => void start()}>
            {complete ? "Check again" : kept && kept.files > 0 ? "Download the rest" : "Download everything"}
          </Button>
        )}
      </div>
      {running && progress && (
        <div className="mt-3 space-y-1.5" aria-live="polite">
          <Progress value={progress.totalBytes ? (progress.bytes / progress.totalBytes) * 100 : 0} />
          <p className="text-xs text-muted-foreground">
            {mb(progress.bytes)} of {mb(progress.totalBytes)} · {progress.done.toLocaleString()} of {progress.total.toLocaleString()} files
          </p>
        </div>
      )}
    </div>
  );
}
