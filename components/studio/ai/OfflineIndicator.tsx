"use client";
// A small mark that says Offline AI is on, wherever AI is used. It is the quick proof: if it is showing, the Studio's network guard is refusing every AI request
// and usage analytics is paused (see lib/ai/offline.ts); the full list of what the guard saw is in Settings → AI → Offline AI.

import { useSyncExternalStore } from "react";
import { isOfflineAi } from "@/lib/ai/offline";
import { subscribeAiPolicy } from "@/lib/ai/policy-state";

/** Whether Offline AI is on, kept current as it is switched (this tab or another). */
export function useOfflineAi(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const stop = subscribeAiPolicy(notify);
      window.addEventListener("storage", notify);
      return () => {
        stop();
        window.removeEventListener("storage", notify);
      };
    },
    () => isOfflineAi(),
    () => false,
  );
}

export function OfflineIndicator({ className }: { className?: string }) {
  const on = useOfflineAi();
  if (!on) return null;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10.5px] font-medium text-primary ${className ?? ""}`} title="Offline AI is on: no AI request leaves this device, and usage analytics is paused.">
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-primary" />
      Offline AI
    </span>
  );
}
