"use client";

// Finishes a "Sign in with Hugging Face" (lib/huggingface/oauth.ts). The address holds a one-time code and a state; the page reads them once, takes
// them out of the address at once (so they are in no history entry, no screenshot and nothing that reads the address), swaps the code for a token with a
// request the browser makes itself, keeps the token, and either tells the Studio tab that opened it and closes, or, when the sign-in had to take over the
// whole page, goes back to where the person was. An error is shown in words and never holds the code.

import { useEffect, useRef, useState } from "react";
import { completeHfSignIn, HF_SIGNIN_CHANNEL, safeReturnTo, type SignInMessage } from "@/lib/huggingface/oauth";

type Phase = { name: "working" } | { name: "done"; who: string; popup: boolean } | { name: "failed"; message: string; returnTo?: string };

/** An error message with the code and the state taken out, whatever library produced it. */
export function sanitizeAuthError(message: string): string {
  return message
    .replace(/([?&#])(code|state|access_token|id_token)=[^&\s"']*/gi, "$1$2=…")
    .replace(/https?:\/\/\S*\/oauth\/callback\/huggingface\S*/g, "the sign-in address")
    .slice(0, 300);
}

/** What happens once the token is kept: a popup tells the page that opened it and closes; a page that was taken over goes back to where the person was. */
export function afterSignIn(state: { mode: "popup" | "redirect"; returnTo?: string }, hasOpener: boolean): { kind: "tell-and-close" } | { kind: "go"; to: string } {
  if (state.mode === "popup" && hasOpener) return { kind: "tell-and-close" };
  return { kind: "go", to: safeReturnTo(state.returnTo) ?? "/studio" };
}

export function HuggingFaceCallback() {
  const [phase, setPhase] = useState<Phase>({ name: "working" });
  const started = useRef(false);

  useEffect(() => {
    // React runs an effect twice in development; the code can be used once.
    if (started.current) return;
    started.current = true;
    const redirectedUrl = window.location.href;
    window.history.replaceState(null, "", window.location.pathname);

    const told = (message: SignInMessage) => {
      try {
        const channel = new BroadcastChannel(HF_SIGNIN_CHANNEL);
        channel.postMessage(message);
        channel.close();
      } catch {
        // A browser without BroadcastChannel: the Studio tab notices the connection when it next looks.
      }
    };

    (async () => {
      try {
        const { account, state } = await completeHfSignIn(redirectedUrl);
        const next = afterSignIn(state, !!window.opener);
        if (next.kind === "tell-and-close") {
          told({ type: "signin", ok: true, account });
          setPhase({ name: "done", who: account.name, popup: true });
          window.setTimeout(() => window.close(), 400);
        } else {
          setPhase({ name: "done", who: account.name, popup: false });
          window.location.replace(next.to);
        }
      } catch (error) {
        const message = sanitizeAuthError(error instanceof Error ? error.message : String(error));
        told({ type: "signin", ok: false, error: message });
        setPhase({ name: "failed", message });
      }
    })();
  }, []);

  return (
    <main className="grid min-h-screen place-items-center bg-background px-6 text-foreground">
      <div className="max-w-[420px] text-center" role="status" aria-live="polite">
        <h1 className="font-display text-lg font-semibold">
          {phase.name === "working" && "Signing in with Hugging Face…"}
          {phase.name === "done" && `Signed in as ${phase.who || "your Hugging Face account"}`}
          {phase.name === "failed" && "The sign-in did not finish"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {phase.name === "working" && "Finishing in this browser. Nothing passes through DLWAY's servers."}
          {phase.name === "done" && (phase.popup ? "This window closes by itself. If it does not, close it and go back to the Studio." : "Taking you back to where you were.")}
          {phase.name === "failed" && phase.message}
        </p>
        {phase.name === "failed" && (
          <button type="button" onClick={() => (window.opener ? window.close() : window.location.replace("/studio"))} className="mt-5 rounded-lg border border-border px-4 py-2 text-sm hover:bg-foreground/[0.05]">
            {typeof window !== "undefined" && window.opener ? "Close this window" : "Back to the Studio"}
          </button>
        )}
      </div>
    </main>
  );
}
