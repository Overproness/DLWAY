"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import { hfSignInAvailable, signInWithHuggingFace } from "@/lib/huggingface/oauth";
import { createSignInQueue, setSignInHandler } from "@/lib/pipelines/runtime/publishApprovals";

/**
 * The question a pipeline asks when it is about to publish and Hugging Face is not connected, or the sign-in has run out: one click, which is what the browser needs to open the
 * sign-in's popup. Mounted once, in Studio; steps reach it through the handler registered in lib/pipelines/runtime/publishApprovals.ts. A run nobody started by hand never gets here: it
 * stops and says what to do.
 */
export function PublishSignInDialog() {
  const queue = useMemo(() => createSignInQueue(), []);
  const pending = useSyncExternalStore(
    queue.subscribe,
    () => JSON.stringify(queue.pending().map((p) => p.id)),
    () => "[]",
  );
  const first = pending === "[]" ? undefined : queue.pending()[0];
  const [state, setState] = useState<{ id: string; busy: boolean; error: string | null }>({ id: "", busy: false, error: null });
  const mine = state.id === first?.id ? state : { id: first?.id ?? "", busy: false, error: null };

  useEffect(() => {
    setSignInHandler(queue.request);
    return () => setSignInHandler(null);
  }, [queue]);

  const available = hfSignInAvailable();
  const signIn = async () => {
    if (!first) return;
    const id = first.id;
    setState({ id, busy: true, error: null });
    const outcome = await signInWithHuggingFace();
    if (outcome.kind === "signed-in") return queue.answer(id, { signedIn: true });
    setState({ id, busy: false, error: outcome.kind === "failed" ? outcome.error : outcome.kind === "closed" ? "The sign-in window was closed before it finished." : "The sign-in is continuing in this window." });
  };

  return (
    <AlertDialog open={!!first} onOpenChange={(open) => !open && first && queue.answer(first.id, { signedIn: false })}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Sign in to Hugging Face to publish?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2 text-sm">
              <p>
                A pipeline is about to publish{first?.request.what ? <> <strong>{first.request.what}</strong></> : " a deployment"} to Hugging Face. {first?.request.reason}
              </p>
              <p>
                {available
                  ? "Sign in with a click and the run goes on. A sign-in lasts a few hours; a token pasted in Deployment → Publish does not run out, which is what a scheduled run needs."
                  : "Sign-in is not set up at this address. Paste a token in Deployment → Publish, then run the step again."}
              </p>
              {mine.error && <p className="text-destructive">{mine.error}</p>}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Don&rsquo;t publish</AlertDialogCancel>
          {available && (
            <button type="button" disabled={mine.busy} className={buttonVariants({ variant: "default" })} onClick={() => void signIn()}>
              {mine.busy ? "Signing in…" : "Sign in with Hugging Face"}
            </button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
