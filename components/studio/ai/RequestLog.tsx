"use client";
// What the network guard saw while Offline AI was on: each request's time, method, destination (origin and path only), kind, size and whether it was allowed.
// It holds no payload, query string or credential, so it can be exported and shown to an administrator. Kept for this session only.

import { useMemo, useState, useSyncExternalStore } from "react";
import { clearRequestLog, exportRequestLog, getRequestLog, offlineSummary, subscribeRequestLog, type RequestKind } from "@/lib/ai/offline";
import { downloadBlob } from "@/lib/download";
import { HubButton } from "../datahub/ui/hub";

const KIND_LABEL: Record<RequestKind, string> = { ai: "AI", analytics: "Analytics", "local-model": "Model on this computer", other: "Other" };
const time = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const size = (bytes: number | null): string => (bytes === null ? "–" : bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`);

export function RequestLog() {
  const log = useSyncExternalStore(subscribeRequestLog, getRequestLog, () => []);
  const [everything, setEverything] = useState(false);
  const shown = useMemo(() => (everything ? log : log.filter((entry) => entry.kind !== "other")).slice().reverse(), [log, everything]);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground" aria-live="polite">
          {offlineSummary(log)}
        </p>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={everything} onChange={(e) => setEverything(e.target.checked)} />
          Show every request, not only AI and analytics
        </label>
        <HubButton size="sm" variant="outline" disabled={log.length === 0} onClick={() => downloadBlob(new Blob([exportRequestLog()], { type: "application/json" }), "offline-ai-request-log.json")}>
          Export
        </HubButton>
        <HubButton size="sm" variant="outline" disabled={log.length === 0} onClick={clearRequestLog}>
          Clear
        </HubButton>
      </div>
      {shown.length === 0 ? (
        <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">Nothing yet. Requests appear here, with Offline AI on, as the Studio makes them: the ones it refused as well as the ones it allowed.</p>
      ) : (
        <div className="max-h-72 overflow-auto rounded-md border border-border">
          <table className="w-full min-w-[560px] text-xs">
            <thead className="sticky top-0 bg-background text-left text-[10.5px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-2 py-1">Time</th>
                <th className="px-2">Request</th>
                <th className="px-2">Kind</th>
                <th className="px-2 text-right">Sent</th>
                <th className="px-2">Result</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((entry) => (
                <tr key={entry.id} className="border-t border-border/60 align-top">
                  <td className="whitespace-nowrap px-2 py-1 font-mono text-muted-foreground">{time(entry.at)}</td>
                  <td className="break-all px-2 font-mono">
                    {entry.method} {entry.destination}
                  </td>
                  <td className="whitespace-nowrap px-2">{KIND_LABEL[entry.kind]}</td>
                  <td className="whitespace-nowrap px-2 text-right font-mono tabular-nums">{size(entry.bytes)}</td>
                  <td className={`px-2 ${entry.allowed ? "text-muted-foreground" : "text-destructive"}`}>{entry.allowed ? "allowed" : "blocked"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
