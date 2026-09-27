"use client";
import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { RefreshKaggleAdapterConfig } from "@/lib/pipelines/adapters/refreshKaggleAdapter";
import { kaggleDatasetProblem } from "@/lib/pipelines/data/kaggleRef";
import { OutputDatasetSection } from "./OutputDatasetSection";

const FIELD = "text-[11px] font-semibold uppercase tracking-wider text-muted-foreground";

export function RefreshKaggleForm({ config, update }: { config: RefreshKaggleAdapterConfig; update: (config: RefreshKaggleAdapterConfig) => void }) {
  const id = useId();
  const problem = config.dataset.trim() ? kaggleDatasetProblem(config.dataset) : null;

  return (
    <>
      <p className="text-xs text-muted-foreground">
        Follows a Kaggle dataset. Each run asks Kaggle for its version; when there is a newer one, it downloads it, reads one table file from it and publishes that as the next version of a dataset. When Kaggle hasn&rsquo;t changed
        since the last successful run, nothing is downloaded.
      </p>

      <div className="space-y-1">
        <Label htmlFor={`${id}-dataset`} className={FIELD}>
          Kaggle dataset
        </Label>
        <Input id={`${id}-dataset`} value={config.dataset} onChange={(e) => update({ ...config, dataset: e.target.value })} placeholder="owner/dataset, or its kaggle.com address" className="h-8 text-xs" />
        {problem && <p className="text-[11px] text-destructive">{problem}</p>}
      </div>

      <div className="space-y-1">
        <Label htmlFor={`${id}-file`} className={FIELD}>
          File to read (optional)
        </Label>
        <Input id={`${id}-file`} value={config.fileName ?? ""} onChange={(e) => update({ ...config, fileName: e.target.value || undefined })} placeholder="data.csv" className="h-8 text-xs" />
        <p className="text-[10px] text-muted-foreground">Leave it empty when the download holds one table file. When it holds several, say which one — the step lists them if you don&rsquo;t.</p>
      </div>

      <p className="text-[10px] leading-snug text-muted-foreground">
        It uses the Kaggle key saved under your DLWAY account (the same as importing from Kaggle in Data Hub), so you have to be signed in. Downloads up to 150 MB, tables up to 100 MB. It runs in your browser, so nothing is refreshed
        while Studio is closed.
      </p>

      <div className="space-y-2">
        <Label className={FIELD}>When Kaggle has nothing newer</Label>
        <RadioGroup value={config.whenUnchanged ?? "skip"} onValueChange={(v) => update({ ...config, whenUnchanged: v === "pass" ? "pass" : undefined })}>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="skip" id={`${id}-skip`} />
            <Label htmlFor={`${id}-skip`} className="text-xs font-normal">
              Skip the steps after it
            </Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="pass" id={`${id}-pass`} />
            <Label htmlFor={`${id}-pass`} className="text-xs font-normal">
              Hand on the version it delivered last time
            </Label>
          </div>
        </RadioGroup>
        <button type="button" className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted/50" onClick={() => update({ ...config, restartToken: (config.restartToken ?? 0) + 1 })}>
          Publish again on the next run, even if nothing changed
        </button>
        {(config.restartToken ?? 0) > 0 && <p className="text-[10px] text-muted-foreground">Requested — it takes effect on the next run.</p>}
      </div>

      <OutputDatasetSection value={config.output} onChange={(output) => update({ ...config, output })} excludeDatasetIds={[]} defaultNameHint="<file name in the download>" />
    </>
  );
}
