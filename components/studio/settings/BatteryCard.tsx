"use client";
// "Pause long work on a low battery" (module plan M14 §3.2, decision D4): on by default at 20% when unplugged, adjustable, and not shown at all where the browser has no battery
// information (only Chromium has it). What it pauses today is work in the job centre that can pause, a tuning search; a training run saves its progress after each
// checkpoint instead (Training → Save progress in this browser) and can be resumed.

import { useSyncExternalStore } from "react";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { BATTERY_THRESHOLDS, browserGetBattery, getBatteryPolicy, setBatteryPolicy, subscribeBatteryPolicy } from "@/lib/training/batteryPolicy";

function subscribe(notify: () => void): () => void {
  const stop = subscribeBatteryPolicy(notify);
  window.addEventListener("storage", notify);
  return () => {
    stop();
    window.removeEventListener("storage", notify);
  };
}

export function BatteryCard() {
  const raw = useSyncExternalStore(subscribe, () => JSON.stringify(getBatteryPolicy()), () => JSON.stringify({ on: true, threshold: 0.2 }));
  const policy = JSON.parse(raw) as { on: boolean; threshold: number };
  const supported = useSyncExternalStore(
    () => () => {},
    () => browserGetBattery() !== undefined,
    () => false,
  );
  if (!supported) return null;
  return (
    <Card id="battery" className="scroll-mt-4 p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold">Pause long work on a low battery</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            On a laptop that is not plugged in, a tuning search in the job centre pauses itself below the charge you choose and goes on by itself when the charger is back. A pause you asked for yourself is never undone by the charger.
            A training run saves its weights after each checkpoint instead, so a dead battery costs one epoch: see Training → Save progress in this browser.
          </p>
          {policy.on && (
            <label className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
              Pause below
              <select
                aria-label="Charge below which long work pauses"
                value={policy.threshold}
                onChange={(event) => setBatteryPolicy({ threshold: Number(event.target.value) })}
                className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground"
              >
                {BATTERY_THRESHOLDS.map((value) => (
                  <option key={value} value={value}>
                    {Math.round(value * 100)}%
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <Switch aria-label="Pause long work on a low battery" checked={policy.on} onCheckedChange={(on) => setBatteryPolicy({ on })} />
      </div>
    </Card>
  );
}
