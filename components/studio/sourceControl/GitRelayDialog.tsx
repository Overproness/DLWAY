"use client";

// Asked before the first clone, pull or push through a git relay (lib/git-relay.ts): which relay, and exactly what it will see. With no
// relay set, the person can use the public test relay knowingly, or set their own in Settings.

import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import type { RelayCheck } from "@/lib/git-relay";

export type RelayQuestion = Exclude<RelayCheck, { kind: "ok" }>;

export function GitRelayDialog({
  question,
  onClose,
  onUseRelay,
  onUsePublicTestRelay,
  onOpenSettings,
}: {
  question: RelayQuestion | null;
  onClose: () => void;
  /** Agree to the relay already set, and carry on. */
  onUseRelay: (relay: string) => void;
  /** No relay set: set the public test relay, agree to it, and carry on. */
  onUsePublicTestRelay: () => void;
  onOpenSettings: () => void;
}) {
  const host = question?.kind === "confirm" ? question.host : "cors.isomorphic-git.org";
  return (
    <AlertDialog open={!!question} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{question?.kind === "confirm" ? `Send git traffic through ${host}?` : "Cloning, pulling and pushing need a git relay"}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2 text-sm text-muted-foreground">
              <p>
                Browsers cannot talk to GitHub&apos;s git service directly, so clone, pull and push go through a relay that passes the traffic on.
                Commits, branches, diffs and history stay in this browser and need no relay.
              </p>
              <p>
                <span className="font-medium text-foreground">{host}</span> would see the repository&apos;s address, your access token (used as the
                password when you push or pull a private repository) and every file sent or received. DLWAY&apos;s server sees none of it.
              </p>
              {(question?.kind === "none" || (question?.kind === "confirm" && question.publicTestRelay)) && (
                <p>
                  {host} is a free public relay run by the isomorphic-git project for testing. For private code, run your own relay (Settings &gt;
                  Source control explains how), or open the project as a folder on disk and use your usual git program.
                </p>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:gap-0">
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction className={buttonVariants({ variant: "outline" })} onClick={onOpenSettings}>
            Choose a relay in Settings
          </AlertDialogAction>
          <AlertDialogAction
            onClick={() => {
              if (question?.kind === "confirm") onUseRelay(question.relay);
              else onUsePublicTestRelay();
            }}
          >
            Use {host}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
