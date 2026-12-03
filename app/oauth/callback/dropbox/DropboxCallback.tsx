"use client";

// Hands Dropbox's answer to the window that asked for the sign-in. The address holds a one-time code and the `state` that window made; the page reads them once, takes them out of the
// address (so they are in no history entry, no screenshot and nothing that reads the address), passes them on a channel only that window listens to, and closes. The window that asked
// swaps the code for a token with a request the browser makes itself; nothing passes through DLWAY's server and nothing else runs on this page.

import { useEffect, useRef, useState } from "react";
import { answerFromAddress, dropboxAnswerChannel } from "@/lib/cloudDrive/dropbox/callbackProtocol";

type Phase = "working" | "done" | "failed";

/** Reads the answer out of the address, clears the address, and tells the window that asked. False when there was no answer to pass on or no one to tell. */
function handOver(): boolean {
  const answer = answerFromAddress(window.location.search);
  window.history.replaceState(null, "", window.location.pathname);
  if (!answer) return false;
  let sent = false;
  try {
    const channel = new BroadcastChannel(dropboxAnswerChannel(answer.state));
    channel.postMessage(answer);
    channel.close();
    sent = true;
  } catch {
    // a browser without BroadcastChannel: the window that opened this one is told directly
  }
  try {
    if (window.opener) {
      window.opener.postMessage(answer, window.location.origin);
      sent = true;
    }
  } catch {
    // no window to tell
  }
  return sent;
}

export function DropboxCallback() {
  const [phase, setPhase] = useState<Phase>("working");
  const started = useRef(false);

  useEffect(() => {
    // React runs an effect twice in development; the answer can be handed over once.
    if (started.current) return;
    started.current = true;
    const handed = handOver();
    window.setTimeout(() => {
      setPhase(handed ? "done" : "failed");
      if (handed) window.setTimeout(() => window.close(), 400);
    }, 0);
  }, []);

  return (
    <main className="grid min-h-screen place-items-center bg-background px-6 text-foreground">
      <div className="max-w-[420px] text-center" role="status" aria-live="polite">
        <h1 className="font-display text-lg font-semibold">{phase === "failed" ? "The sign-in did not finish" : "Signing in with Dropbox…"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {phase === "failed" ? "Close this window and try again from the Studio." : phase === "done" ? "Done. This window closes by itself; if it does not, close it and go back to the Studio." : "Finishing in this browser. This window closes by itself."}
        </p>
      </div>
    </main>
  );
}
