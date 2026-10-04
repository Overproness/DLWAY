"use client";
import { useEffect, useRef, useState } from "react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import { setLeaveProjectHandler, type ActiveRunInfo } from "@/lib/pipelines/runtime/projectSwitchGuard";

interface Pending {
  runs: ActiveRunInfo[];
  stop: () => Promise<void>;
  resolve: (proceed: boolean) => void;
}

/** Shown when the open project is about to be switched or closed while a pipeline is running in it. Mounted once, in Studio. */
export function RunGuardDialog() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [stopping, setStopping] = useState(false);
  const openRef = useRef(false);

  useEffect(
    () =>
      setLeaveProjectHandler(
        (runs, stop) =>
          new Promise<boolean>((resolve) => {
            // A second request while one is being asked about is a double click: leave it unanswered rather than stack dialogs.
            if (openRef.current) return resolve(false);
            openRef.current = true;
            setPending({ runs, stop, resolve });
          }),
      ),
    [],
  );

  const close = (proceed: boolean) => {
    pending?.resolve(proceed);
    openRef.current = false;
    setPending(null);
    setStopping(false);
  };
  const names = pending?.runs.map((r) => `“${r.name}”`).join(", ");

  return (
    <AlertDialog open={!!pending} onOpenChange={(open) => !open && !stopping && close(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{pending && pending.runs.length === 1 ? "A pipeline is running" : "Pipelines are running"}</AlertDialogTitle>
          <AlertDialogDescription>
            {names} {pending && pending.runs.length === 1 ? "is" : "are"} running in this project. Leaving it stops {pending && pending.runs.length === 1 ? "the run" : "the runs"}. Steps that already finished keep what they wrote; the step in progress is stopped, or finishes first if it can&rsquo;t be interrupted.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={stopping}>Keep working</AlertDialogCancel>
          <button
            type="button"
            disabled={stopping}
            className={buttonVariants({ variant: "destructive" })}
            onClick={() => {
              if (!pending) return;
              setStopping(true);
              void pending.stop().finally(() => close(true));
            }}
          >
            {stopping ? "Stopping…" : "Stop the run and continue"}
          </button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
