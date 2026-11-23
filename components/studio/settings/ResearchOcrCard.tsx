"use client";

import { memo } from "react";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { MAX_OCR_LANGUAGES, OCR_LANGUAGES, writeOcrPreferences } from "@/lib/research/ocrPreferences";
import { useOcrPreferences } from "../research/useOcrPreferences";

/** How scanned papers are read in Research: on this device, automatically or on request, in which languages. Stored in this browser. */
export const ResearchOcrCard = memo(function ResearchOcrCard() {
  const preferences = useOcrPreferences();
  const chosen = new Set(preferences.languages);
  const full = chosen.size >= MAX_OCR_LANGUAGES;

  const toggle = (code: string) => {
    const next = chosen.has(code) ? preferences.languages.filter((item) => item !== code) : [...preferences.languages, code];
    // Never none: the engine needs a language, so the last one stays.
    if (next.length) writeOcrPreferences({ ...preferences, languages: next });
  };

  return (
    <Card className="p-6">
      <h3 className="mb-1 text-sm font-semibold">Scanned papers (OCR)</h3>
      <p className="mb-4 text-xs text-muted-foreground">
        When a PDF has pages that are pictures of text, Research reads them with OCR on this device. Nothing is sent anywhere. These choices apply to this browser only.
      </p>
      <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-border p-3">
        <span className="min-w-0">
          <span className="block text-sm font-medium">Read scanned pages automatically</span>
          <span className="block text-xs text-muted-foreground">
            {preferences.auto ? "On. A source's scanned pages are read as soon as it is added; you can cancel." : "Off. Scanned pages wait until you choose Run OCR on the source."}
          </span>
        </span>
        <Switch checked={preferences.auto} onCheckedChange={(auto) => writeOcrPreferences({ ...preferences, auto })} aria-label="Read scanned pages automatically" />
      </label>

      <fieldset className="mt-5">
        <legend className="text-xs font-medium">Languages of the papers</legend>
        <p className="mb-2 mt-1 text-[11px] leading-snug text-muted-foreground">
          English is served with the app. Any other language is downloaded from a public CDN (cdn.jsdelivr.net) the first time it is used, then kept by the browser; that is the only OCR request that leaves this device.
          Reading in several languages at once is slower, so up to {MAX_OCR_LANGUAGES} can be chosen.
        </p>
        <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {OCR_LANGUAGES.map((language) => {
            const on = chosen.has(language.code);
            return (
              <label key={language.code} className={`flex items-center gap-2 text-xs ${!on && full ? "opacity-50" : "cursor-pointer"}`}>
                <input type="checkbox" checked={on} disabled={(!on && full) || (on && chosen.size === 1)} onChange={() => toggle(language.code)} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" />
                <span>{language.label}</span>
                {language.code === "eng" && <span className="text-[10px] text-muted-foreground">with the app</span>}
              </label>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Reading now in: <span className="font-medium text-foreground">{preferences.languages.map((code) => OCR_LANGUAGES.find((language) => language.code === code)?.label ?? code).join(" + ")}</span>
        </p>
      </fieldset>
    </Card>
  );
});
