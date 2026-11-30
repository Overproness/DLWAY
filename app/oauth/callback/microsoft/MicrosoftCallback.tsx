"use client";

// MSAL's "redirect bridge": reads the one-time answer from the page's address, clears it, and passes it to the window that opened this one, which swaps it for a token with a request the
// browser makes itself. Nothing passes through DLWAY's server, and the page runs nothing else that could read the address.

import { useEffect, useRef, useState } from "react";

export function MicrosoftCallback() {
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    // React runs an effect twice in development; the answer can be used once.
    if (started.current) return;
    started.current = true;
    void import("@azure/msal-browser/redirect-bridge")
      .then(({ broadcastResponseToMainFrame }) => broadcastResponseToMainFrame())
      .catch(() => setFailed(true));
  }, []);

  return (
    <main className="grid min-h-screen place-items-center bg-background px-6 text-foreground">
      <div className="max-w-[420px] text-center" role="status" aria-live="polite">
        <h1 className="font-display text-lg font-semibold">{failed ? "The sign-in did not finish" : "Signing in with Microsoft…"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{failed ? "Close this window and try again from the Studio." : "Finishing in this browser. This window closes by itself."}</p>
      </div>
    </main>
  );
}
