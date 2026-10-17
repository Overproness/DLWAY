"use client";
import { memo, useState } from "react";
import { Card } from "@/components/ui/card";
import { DEFAULT_PIPELINE_SETTINGS, PIPELINE_SETTING_LIMITS, savePipelineSettings, type PipelineSettings } from "@/lib/pipelines/settings";
import { usePipelineSettings } from "@/lib/pipelines/useSettings";

type NumberKey = "runsKeptPerPipeline" | "cleanUpKeepsRuns" | "retryAttempts" | "retryDelaySeconds" | "parallelSteps";

const FIELDS: { key: NumberKey; label: string; hint: string; unit?: string }[] = [
  { key: "runsKeptPerPipeline", label: "Runs kept per pipeline", hint: "When a run starts, a pipeline's oldest finished runs beyond this many are removed. Runs in progress and the run an incremental step needs are always kept." },
  { key: "cleanUpKeepsRuns", label: "“Clean up history” keeps", hint: "How many of each pipeline's newest runs the Clean up history button leaves; it shows what it would remove before you confirm.", unit: "runs" },
  { key: "retryAttempts", label: "Tries for a step that couldn't start", hint: "For steps that retry (training, evaluation…), unless the step's own settings say otherwise. Only failures that can pass by themselves are retried.", unit: "tries" },
  { key: "retryDelaySeconds", label: "First wait before a retry", hint: "Each further wait is twice as long, up to half a minute.", unit: "seconds" },
  { key: "parallelSteps", label: "Steps at the same time", hint: "When the branches of a pipeline do not depend on each other, this many of its steps run together (1 runs them one after another). Two branches that write to the same table should be ordered with “Run after”.", unit: "steps" },
];

/** A number field that is written when you finish (leave it, or press Enter), not on every key: typing "100" must not be cut to the minimum at "1". */
function NumberField({ id, value, min, max, onCommit }: { id: string; value: number; min: number; max: number; onCommit: (value: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const commit = () => {
    if (typed !== null && typed.trim() !== "") onCommit(Number(typed));
    setTyped(null);
  };
  return (
    <input
      id={id}
      type="number"
      min={min}
      max={max}
      value={typed ?? String(value)}
      onChange={(e) => setTyped(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
      className="w-20 rounded-md border border-border bg-background px-2 py-1 font-mono text-xs outline-none focus:border-primary/60"
    />
  );
}

/** How pipelines behave by default: how much history to keep, how stubborn retries are, and what a new schedule does about missed runs. Stored in this browser. */
export const PipelinesCard = memo(function PipelinesCard() {
  const settings = usePipelineSettings();

  return (
    <Card className="p-6">
      <h3 className="mb-1 text-sm font-semibold">Pipelines</h3>
      <p className="mb-5 text-xs text-muted-foreground">
        Defaults for pipeline runs. They apply to this browser only; alerts for finished runs follow the Notifications settings above.
      </p>
      <div className="space-y-4">
        {FIELDS.map(({ key, label, hint, unit }) => {
          const [min, max] = PIPELINE_SETTING_LIMITS[key];
          const id = `pipeline-setting-${key}`;
          return (
            <div key={key}>
              <label htmlFor={id} className="flex items-center gap-2 text-xs">
                <span className="font-medium">{label}</span>
                <NumberField id={id} value={settings[key]} min={min} max={max} onCommit={(value) => void savePipelineSettings({ [key]: value } as Partial<PipelineSettings>)} />
                {unit && <span className="text-muted-foreground">{unit}</span>}
                <span className="ml-auto text-[10px] text-muted-foreground">
                  {min}-{max}, default {DEFAULT_PIPELINE_SETTINGS[key]}
                </span>
              </label>
              <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{hint}</p>
            </div>
          );
        })}
        <div>
          <label htmlFor="pipeline-setting-catchUp" className="flex items-center gap-2 text-xs">
            <span className="font-medium">New schedules, when a run was missed</span>
            <select
              id="pipeline-setting-catchUp"
              value={settings.catchUp}
              onChange={(e) => void savePipelineSettings({ catchUp: e.target.value === "skip" ? "skip" : "once" })}
              className="rounded-md border border-border bg-background px-2 py-1 text-xs outline-none focus:border-primary/60"
            >
              <option value="once">Run it once when the project is open again</option>
              <option value="skip">Skip it</option>
            </select>
          </label>
          <p className="mt-1 text-[11px] leading-snug text-muted-foreground">The starting choice for a schedule you add; each pipeline&rsquo;s own schedule can still be set differently. Schedules run only while DLWAY is open in a tab.</p>
        </div>
      </div>
    </Card>
  );
});
