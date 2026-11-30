"use client";
// Data saver and "data used this session" (module plan M14 §3.4). Data saver follows the browser by default (on when the browser asks sites for less data or the connection is
// slow) and can be turned on or off here; while it is on, the Hugging Face import starts from the first split and queries in place instead of copying the whole dataset. The
// meter counts what this tab downloaded, by what for, from the size each response says it has; an optional price per GB turns it into a rough cost.

import { useState, useSyncExternalStore } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ImportPaceControls } from "@/components/studio/datahub/ui/ImportProgress";
import { useDataSaver } from "@/hooks/use-data-saver";
import { DATA_SAVER_TEXT } from "@/lib/net/dataSaver";
import { getManualDataSaver, setManualDataSaver } from "@/lib/net/dataSaverSetting";
import { USAGE_LABELS, estimatedCost, getUsage, resetUsage, subscribeUsage, totalBytes, type UsageCategory } from "@/lib/net/dataUsage";

const PRICE_KEY = "dlway:data-price-per-gb";
const megabytes = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(bytes > 0 ? 0.01 : 0, bytes / 1024 / 1024).toFixed(2)} MB` : bytes < 1024 ** 3 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(2)} GB`);

function useManual(): boolean | null {
  const raw = useSyncExternalStore(
    (notify) => {
      window.addEventListener("storage", notify);
      return () => window.removeEventListener("storage", notify);
    },
    () => String(getManualDataSaver()),
    () => "null",
  );
  return raw === "true" ? true : raw === "false" ? false : null;
}

export function DataSaverCard() {
  const state = useDataSaver();
  const manual = useManual();
  const usage = useSyncExternalStore(subscribeUsage, () => getUsage(), () => getUsage());
  const [price, setPrice] = useState(() => {
    try {
      return localStorage.getItem(PRICE_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [, force] = useState(0);
  const choose = (value: boolean | null) => {
    setManualDataSaver(value);
    force((n) => n + 1);
  };
  const total = totalBytes(usage);
  const cost = estimatedCost(total, price.trim() === "" ? null : Number(price));
  const choices: { label: string; value: boolean | null }[] = [
    { label: "Follow my browser", value: null },
    { label: "On", value: true },
    { label: "Off", value: false },
  ];
  return (
    <Card id="data-saver" className="scroll-mt-4 p-6">
      <h3 className="text-sm font-semibold">Data saver and data used</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        For a connection you pay for by the megabyte. While Data saver is on, the Hugging Face import starts from one split and queries it in place instead of copying everything. {state.active && state.reason ? DATA_SAVER_TEXT[state.reason] : "It is off."}
      </p>
      <div role="radiogroup" aria-label="Data saver" className="mt-3 flex flex-wrap gap-1.5">
        {choices.map((choice) => (
          <button
            key={choice.label}
            type="button"
            role="radio"
            aria-checked={manual === choice.value}
            onClick={() => choose(choice.value)}
            className={`rounded-md border px-2.5 py-1 text-xs transition-colors ${manual === choice.value ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
          >
            {choice.label}
          </button>
        ))}
      </div>

      <div className="mt-5">
        <h4 className="text-xs font-semibold">Import speed</h4>
        <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
          A cap on how fast a dataset is downloaded (Kaggle, Hugging Face and links), and a gentle pace for unpacking an archive and reading its files, which leaves the page time to answer while a big import runs. Both can also be changed while an import is running, under it in the Add data screen.
        </p>
        <ImportPaceControls className="mt-2" />
      </div>

      <div className="mt-5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold">Used since this tab opened</h4>
          <Button size="sm" variant="outline" onClick={() => resetUsage()}>
            Reset
          </Button>
        </div>
        <table className="mt-2 w-full text-xs">
          <tbody>
            {(Object.keys(USAGE_LABELS) as UsageCategory[]).map((category) => (
              <tr key={category} className="border-t border-border/60">
                <td className="py-1 pr-3 text-muted-foreground">{USAGE_LABELS[category]}</td>
                <td className="py-1 text-right font-mono tabular-nums">{megabytes(usage.bytes[category])}</td>
              </tr>
            ))}
            <tr className="border-t border-border font-semibold">
              <td className="py-1 pr-3">Total</td>
              <td className="py-1 text-right font-mono tabular-nums">{megabytes(total)}</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
          An estimate from the size each response says it has{usage.unsized > 0 ? `; ${usage.unsized} response${usage.unsized === 1 ? "" : "s"} did not say, and are not counted` : ""}. It does not include the Studio page itself, or anything a browser downloads outside the page. Nothing here is sent anywhere.
        </p>
        <label className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          Price per GB (optional)
          <Input
            aria-label="Price per gigabyte"
            inputMode="decimal"
            value={price}
            onChange={(event) => {
              setPrice(event.target.value);
              try {
                localStorage.setItem(PRICE_KEY, event.target.value);
              } catch {
                // Not remembered this time.
              }
            }}
            placeholder="e.g. 2"
            className="h-7 w-24 text-xs"
          />
          {cost !== null && <span className="font-mono text-foreground">≈ {cost.toFixed(cost < 0.01 ? 4 : 2)}</span>}
        </label>
      </div>
    </Card>
  );
}
