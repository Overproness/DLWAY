"use client";
import { useSyncExternalStore } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import {
  getProjectLockState,
  subscribeProjectLock,
  requestProjectLockTakeover,
  setActiveProjectId,
} from "@/lib/project-store";

/**
 * Blocks the Studio UI when the active project is already open (leader) in another tab —
 * see lib/tabLock.ts for why: two tabs each holding a stale in-memory project snapshot can
 * silently clobber each other's writes. Mounted once, unconditionally, in components/studio/StudioShell.tsx
 * so it applies no matter which view the user is on.
 */
export function ProjectLockOverlay() {
  // useSyncExternalStore rather than useState+useEffect: getProjectLockState() is a pure,
  // safe-anywhere (including SSR) synchronous read, and this avoids the narrow window between
  // an effect-based initial read and its subscription attaching where a state change could be
  // missed — the exact class of external-store subscription this hook exists for.
  const state = useSyncExternalStore(subscribeProjectLock, getProjectLockState, getProjectLockState);

  const blocked = state === "blocked";

  return (
    <AlertDialog open={blocked}>
      <AlertDialogContent onEscapeKeyDown={(e) => e.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>This project is open in another tab</AlertDialogTitle>
          <AlertDialogDescription>
            Only one tab can actively edit a project at a time, so changes made here and there
            can&apos;t silently overwrite each other. Working here instead will ask the other tab to
            release it. It&apos;ll see this same choice.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => setActiveProjectId(null)}>
            Go to Projects
          </AlertDialogCancel>
          <AlertDialogAction onClick={() => requestProjectLockTakeover()}>
            Work here instead
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
