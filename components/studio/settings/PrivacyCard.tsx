"use client";

import { memo, useEffect, useSyncExternalStore } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { analyticsAllowedHere, browserAsksNotToTrack, getAnalyticsChoice, setAnalyticsChoice, subscribeAnalyticsChoice } from "@/lib/analytics/preference";
import { getConnections, startConnectionLog, subscribeConnections, type Connection } from "@/lib/privacy/networkActivity";
import { VIA_LABELS } from "@/lib/privacy/networkInventory";

const subscribe = (listener: () => void) => subscribeAnalyticsChoice(listener);
const choiceNow = () => getAnalyticsChoice();
const choiceOnServer = () => null;

export const PrivacyCard = memo(function PrivacyCard() {
  const choice = useSyncExternalStore(subscribe, choiceNow, choiceOnServer);
  const doNotTrack = typeof navigator !== "undefined" && browserAsksNotToTrack();
  const on = analyticsAllowedHere(choice, doNotTrack);

  return (
    <Card className="p-6">
      <h3 className="mb-1 text-sm font-semibold">Usage analytics</h3>
      <p className="mb-4 text-xs text-muted-foreground">
        DLWAY records which parts of the app are opened, how long each is used, which site sent you here, which buttons are clicked, which errors appear, the main things people get done (such as making a project or training a model), and for AI features the model used, its token counts and response times, so we can fix what trips people up and see what is used. It never records your files, datasets,
        code, prompts, AI answers or keys, and it is not tied to your name or email. This setting applies to this browser only. It does not change the daily count of how many accounts were used, which our server makes and which has no names and no details of what anyone did.
      </p>
      <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-border p-3">
        <span className="min-w-0">
          <span className="block text-sm font-medium">Share usage information</span>
          <span className="block text-xs text-muted-foreground">
            {on ? "On. Turn it off and nothing is sent." : choice === null && doNotTrack ? "Off, because your browser sends a Do Not Track signal. Turn it on to share anyway." : "Off. Nothing is sent."}
          </span>
        </span>
        <Switch checked={on} onCheckedChange={(next) => setAnalyticsChoice(next ? "on" : "off")} aria-label="Share usage information" />
      </label>
      <p className="mt-3 text-xs text-muted-foreground">
        The full list of what is recorded is in the{" "}
        <Link href="/privacy" className="text-primary underline underline-offset-2">
          privacy policy
        </Link>
        .
      </p>
      <ConnectionsThisSession />
    </Card>
  );
});

const noConnections: Connection[] = [];

/** The other sites this page has contacted since it opened (lib/privacy/networkActivity.ts), with the feature each belongs to. */
function ConnectionsThisSession() {
  useEffect(() => startConnectionLog(), []);
  const connections = useSyncExternalStore(subscribeConnections, getConnections, () => noConnections);
  return (
    <div className="mt-6 border-t border-border pt-5">
      <h3 className="mb-1 text-sm font-semibold">Connections this session</h3>
      <p className="mb-3 text-xs text-muted-foreground">
        Other sites this page has contacted since it opened, matched to the online features in the privacy policy. Requests made inside
        workers (Python, training) are not listed here, and a page could misreport itself: your browser&apos;s developer tools (F12, Network
        tab) are the real check.
      </p>
      {connections.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">None. This page has talked only to DLWAY&apos;s own site.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {connections.map((c) => (
            <li key={c.host} className="flex items-start justify-between gap-3 px-3 py-2 text-xs">
              <span className="min-w-0">
                <span className="block truncate font-mono">{c.host}</span>
                <span className={c.entry ? "block text-muted-foreground" : "block text-destructive"}>
                  {c.entry ? `${c.entry.feature} · ${VIA_LABELS[c.entry.via]}` : "Not in DLWAY's list of online features. Please tell us at support@dlway.org."}
                </span>
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">{c.count}×</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
