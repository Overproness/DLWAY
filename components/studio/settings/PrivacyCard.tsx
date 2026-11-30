"use client";

import { memo, useSyncExternalStore } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { analyticsAllowedHere, browserAsksNotToTrack, getAnalyticsChoice, setAnalyticsChoice, subscribeAnalyticsChoice } from "@/lib/analytics/preference";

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
        DLWAY records which parts of the app are opened, how long each is used, which site sent you here, which buttons are clicked, which errors appear and the main things people get done (such as making a project or training a model), so we can fix what trips people up and see what is used. It never records your files, datasets,
        code, prompts or keys, and it is not tied to your name or email. This setting applies to this browser only. It does not change the daily count of how many accounts were used, which our server makes and which has no names and no details of what anyone did.
      </p>
      <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-border p-3">
        <span className="min-w-0">
          <span className="block text-sm font-medium">Share anonymous usage information</span>
          <span className="block text-xs text-muted-foreground">
            {on ? "On. Turn it off and nothing is sent." : choice === null && doNotTrack ? "Off, because your browser sends a Do Not Track signal. Turn it on to share anyway." : "Off. Nothing is sent."}
          </span>
        </span>
        <Switch checked={on} onCheckedChange={(next) => setAnalyticsChoice(next ? "on" : "off")} aria-label="Share anonymous usage information" />
      </label>
      <p className="mt-3 text-xs text-muted-foreground">
        The full list of what is recorded is in the{" "}
        <Link href="/privacy" className="text-primary underline underline-offset-2">
          privacy policy
        </Link>
        .
      </p>
    </Card>
  );
});
