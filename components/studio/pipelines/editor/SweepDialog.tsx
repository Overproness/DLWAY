"use client";
import { useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Callout, Dot, HubButton, hubInputClass, hubSelectClass } from "@/components/studio/datahub/ui/hub";
import { loadRunSummaries, type RunSummary } from "@/lib/pipelines/runs/compare";
import { getRun } from "@/lib/pipelines/runs/store";
import { MAX_SWEEP_RUNS, parseSweepValues, type SweepOutcome, type SweepRunResult } from "@/lib/pipelines/runtime/sweep";
import type { ParameterValue, PipelineParameter } from "@/lib/pipelines/types";
import { ComparisonTable } from "./ComparisonTable";

interface SweepDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  parameters: PipelineParameter[];
  /** Publishes the pipeline as it is and runs it once per value; resolves when the sweep ends. */
  start: (parameter: PipelineParameter, values: ParameterValue[], hooks: { onProgress: (results: SweepRunResult[], active: number | null) => void; signal: AbortSignal }) => Promise<SweepOutcome>;
}

const STATUS_TONE: Record<string, "success" | "warn" | "danger" | "neutral"> = { succeeded: "success", succeeded_with_warnings: "warn", gated: "warn", failed: "danger", cancelled: "neutral" };

function placeholderFor(p: PipelineParameter): string {
  if (p.type === "number") return "0.1, 0.01, 0.001";
  if (p.type === "boolean") return "true, false";
  if (p.type === "enum") return (p.options ?? []).join(", ");
  return "first, second";
}

function SweepForm({ projectId, parameters, start, onClose }: Pick<SweepDialogProps, "projectId" | "parameters" | "start"> & { onClose: () => void }) {
  const [parameterName, setParameterName] = useState(parameters[0]?.name ?? "");
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<"setup" | "running" | "done">("setup");
  const [results, setResults] = useState<SweepRunResult[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [stopped, setStopped] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summaries, setSummaries] = useState<RunSummary[]>([]);
  const controller = useRef<AbortController | null>(null);

  const parameter = parameters.find((p) => p.name === parameterName);
  const parsed = parameter && text.trim() !== "" ? parseSweepValues(parameter, text) : null;

  const run = async () => {
    if (!parameter || !parsed?.ok) return;
    const abort = new AbortController();
    controller.current = abort;
    setPhase("running");
    setResults([]);
    setStopped(false);
    setError(null);
    try {
      const outcome = await start(parameter, parsed.values, {
        onProgress: (so_far, index) => {
          setResults([...so_far]);
          setActive(index);
        },
        signal: abort.signal,
      });
      setResults(outcome.results);
      setStopped(outcome.stopped);
      const finished = (await Promise.all(outcome.results.filter((r) => r.runId).map((r) => getRun(r.runId!)))).filter((r): r is NonNullable<typeof r> => !!r);
      setSummaries(await loadRunSummaries(projectId, finished));
      setPhase("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPhase("setup");
    } finally {
      setActive(null);
      controller.current = null;
    }
  };

  if (phase === "setup") {
    return (
      <>
        <div className="grid grid-cols-[minmax(0,12rem)_1fr] items-start gap-3">
          <label className="block text-[11px] text-muted-foreground">
            Parameter to sweep
            <select
              aria-label="Parameter to sweep"
              className={`${hubSelectClass} mt-0.5 w-full`}
              value={parameterName}
              onChange={(e) => {
                setParameterName(e.target.value);
                setText("");
              }}
            >
              {parameters.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} ({p.type === "enum" ? "one of" : p.type})
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[11px] text-muted-foreground">
            Values to try (up to {MAX_SWEEP_RUNS})
            <input aria-label="Values to try" className={`${hubInputClass} mt-0.5`} value={text} onChange={(e) => setText(e.target.value)} placeholder={parameter ? placeholderFor(parameter) : ""} />
          </label>
        </div>
        {parameter && (parameter.type === "enum" || parameter.type === "boolean") && (
          <div>
            <HubButton variant="outline" size="sm" onClick={() => setText(parameter.type === "boolean" ? "true, false" : (parameter.options ?? []).join(", "))}>
              Try every option
            </HubButton>
          </div>
        )}
        {parsed && !parsed.ok && <p className="text-[11px] text-destructive">{parsed.message}</p>}
        {error && <Callout tone="danger">{error}</Callout>}
        <p className="text-[10px] leading-snug text-muted-foreground">
          The pipeline runs once per value, one after another, using the other parameters as they are in the Run panel. Each is a normal run that stays in the history. Steps that don&rsquo;t depend on
          this parameter are reused between runs when their inputs haven&rsquo;t changed.
        </p>
        <div className="flex justify-end gap-2">
          <HubButton variant="outline" size="md" onClick={onClose}>
            Cancel
          </HubButton>
          <HubButton variant="gradient" size="md" disabled={!parsed?.ok} onClick={() => void run()}>
            {parsed?.ok ? `Run ${parsed.values.length} run${parsed.values.length === 1 ? "" : "s"}` : "Run sweep"}
          </HubButton>
        </div>
      </>
    );
  }

  return (
    <>
      <ul className="space-y-1 text-xs" aria-label="Sweep progress">
        {(parsed?.ok ? parsed.values : []).map((value, i) => {
          const result = results[i];
          const label = result?.status ? result.status.replace(/_/g, " ") : result?.issues ? "could not start" : active === i ? "running…" : "waiting";
          return (
            <li key={i} className="flex items-center gap-2">
              <Dot tone={result?.status ? (STATUS_TONE[result.status] ?? "neutral") : result?.issues ? "danger" : active === i ? "accent" : "neutral"} glow={active === i} />
              <span className="font-mono">
                {parameterName} = {String(value)}
              </span>
              <span className="text-muted-foreground capitalize">— {label}</span>
              {result?.issues && <span className="truncate text-destructive">{result.issues[0]}</span>}
            </li>
          );
        })}
      </ul>
      {phase === "running" && (
        <div className="flex justify-end">
          <HubButton variant="outline" size="md" onClick={() => controller.current?.abort()}>
            Stop sweep
          </HubButton>
        </div>
      )}
      {phase === "done" && (
        <>
          {stopped && <Callout tone="warn">The sweep was stopped, so the remaining values did not run.</Callout>}
          <ComparisonTable summaries={summaries} />
          <div className="flex justify-end gap-2">
            <HubButton variant="outline" size="md" onClick={() => setPhase("setup")}>
              Another sweep
            </HubButton>
            <HubButton variant="gradient" size="md" onClick={onClose}>
              Done
            </HubButton>
          </div>
        </>
      )}
    </>
  );
}

/** Runs the pipeline over several values of one parameter and lines the results up. */
export function SweepDialog({ open, onOpenChange, projectId, parameters, start }: SweepDialogProps) {
  // While a sweep runs the dialog stays open: closing it would leave runs going with nothing to stop them.
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !(busy && !next) && onOpenChange(next)}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Sweep a parameter</DialogTitle>
          <DialogDescription>Run this pipeline with several values of one parameter, then compare what each run produced.</DialogDescription>
        </DialogHeader>
        <SweepForm
          projectId={projectId}
          parameters={parameters}
          start={async (parameter, values, hooks) => {
            setBusy(true);
            try {
              return await start(parameter, values, hooks);
            } finally {
              setBusy(false);
            }
          }}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
