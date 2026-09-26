"use client";
import { useMemo, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Callout, Dot, HubButton, hubInputClass, hubSelectClass } from "@/components/studio/datahub/ui/hub";
import { loadRunSummaries, type RunSummary } from "@/lib/pipelines/runs/compare";
import { getRun } from "@/lib/pipelines/runs/store";
import { MAX_SWEEP_RUNS, checkAxes, combinations, countCombinations, parseSweepValues, type SweepAxis, type SweepOutcome, type SweepRunResult } from "@/lib/pipelines/runtime/sweep";
import type { PipelineParameter } from "@/lib/pipelines/types";
import { ComparisonTable } from "./ComparisonTable";

interface SweepDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  parameters: PipelineParameter[];
  /** True when a step reads only what is new since the last successful run: a sweep's later runs would find nothing new. */
  hasIncrementalStep?: boolean;
  /** Publishes the pipeline as it is and runs it once per combination of values; resolves when the sweep ends. */
  start: (axes: SweepAxis[], hooks: { onProgress: (results: SweepRunResult[], active: number | null) => void; signal: AbortSignal }) => Promise<SweepOutcome>;
}

interface AxisRow {
  name: string;
  text: string;
}

const STATUS_TONE: Record<string, "success" | "warn" | "danger" | "neutral"> = { succeeded: "success", succeeded_with_warnings: "warn", gated: "warn", failed: "danger", cancelled: "neutral" };

function placeholderFor(p: PipelineParameter): string {
  if (p.type === "number") return "0.1, 0.01, 0.001";
  if (p.type === "boolean") return "true, false";
  if (p.type === "enum") return (p.options ?? []).join(", ");
  return "first, second";
}

const describeValues = (values: Record<string, unknown>) =>
  Object.entries(values)
    .map(([name, value]) => `${name} = ${String(value)}`)
    .join(", ");

function SweepForm({ projectId, parameters, start, onClose }: Pick<SweepDialogProps, "projectId" | "parameters" | "start"> & { onClose: () => void }) {
  const [rows, setRows] = useState<AxisRow[]>([{ name: parameters[0]?.name ?? "", text: "" }]);
  const [phase, setPhase] = useState<"setup" | "running" | "done">("setup");
  const [results, setResults] = useState<SweepRunResult[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [stopped, setStopped] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summaries, setSummaries] = useState<RunSummary[]>([]);
  const controller = useRef<AbortController | null>(null);

  // What each row parses to: the parameter, and either its values or what is wrong with them.
  const parsed = useMemo(
    () =>
      rows.map((row) => {
        const parameter = parameters.find((p) => p.name === row.name);
        if (!parameter) return { parameter: undefined, result: null };
        return { parameter, result: row.text.trim() === "" ? null : parseSweepValues(parameter, row.text) };
      }),
    [rows, parameters],
  );
  const axes: SweepAxis[] | null = parsed.every((p) => p.parameter && p.result?.ok)
    ? parsed.map((p) => ({ parameter: p.parameter!, values: (p.result as { ok: true; values: SweepAxis["values"] }).values }))
    : null;
  const total = axes ? countCombinations(axes) : 0;
  const problem = axes ? checkAxes(axes) : null;
  const planned = useMemo(() => (axes && !problem ? combinations(axes) : []), [axes, problem]);
  const unused = parameters.filter((p) => !rows.some((r) => r.name === p.name));

  const setRow = (i: number, patch: Partial<AxisRow>) => setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const run = async () => {
    if (!axes || problem) return;
    const abort = new AbortController();
    controller.current = abort;
    setPhase("running");
    setResults([]);
    setStopped(false);
    setError(null);
    try {
      const outcome = await start(axes, {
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
        <div className="space-y-2">
          {rows.map((row, i) => {
            const parameter = parameters.find((p) => p.name === row.name);
            const result = parsed[i].result;
            return (
              <div key={i}>
                <div className="grid grid-cols-[minmax(0,12rem)_1fr_auto] items-end gap-2">
                  <label className="block text-[11px] text-muted-foreground">
                    {i === 0 ? "Parameter to sweep" : "And another"}
                    <select
                      aria-label={`Parameter to sweep ${i + 1}`}
                      className={`${hubSelectClass} mt-0.5 w-full`}
                      value={row.name}
                      onChange={(e) => setRow(i, { name: e.target.value, text: "" })}
                    >
                      {parameters
                        .filter((p) => p.name === row.name || !rows.some((r) => r.name === p.name))
                        .map((p) => (
                          <option key={p.name} value={p.name}>
                            {p.name} ({p.type === "enum" ? "one of" : p.type})
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="block text-[11px] text-muted-foreground">
                    {i === 0 ? `Values to try` : "Values"}
                    <input aria-label={`Values to try ${i + 1}`} className={`${hubInputClass} mt-0.5`} value={row.text} onChange={(e) => setRow(i, { text: e.target.value })} placeholder={parameter ? placeholderFor(parameter) : ""} />
                  </label>
                  {rows.length > 1 ? (
                    <button type="button" aria-label={`Remove parameter ${i + 1} from the sweep`} className="mb-1 rounded p-1 text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground" onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
                {result && !result.ok && <p className="mt-0.5 text-[11px] text-destructive">{result.message}</p>}
                {parameter && (parameter.type === "enum" || parameter.type === "boolean") && (
                  <button type="button" className="mt-0.5 text-[10px] text-primary hover:underline" onClick={() => setRow(i, { text: parameter.type === "boolean" ? "true, false" : (parameter.options ?? []).join(", ") })}>
                    Try every option
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {unused.length > 0 && (
          <div>
            <HubButton variant="outline" size="sm" onClick={() => setRows((prev) => [...prev, { name: unused[0].name, text: "" }])}>
              <Plus className="h-3 w-3" /> Sweep another parameter too
            </HubButton>
          </div>
        )}
        {problem && <p className="text-[11px] text-destructive">{problem}</p>}
        {error && <Callout tone="danger">{error}</Callout>}
        <p className="text-[10px] leading-snug text-muted-foreground">
          The pipeline runs once for every combination of the values (at most {MAX_SWEEP_RUNS} runs), one after another, using the other parameters as they are in the Run panel. Each is a normal run that stays
          in the history. Steps that don&rsquo;t depend on these parameters are reused between runs when their inputs haven&rsquo;t changed.
        </p>
        <div className="flex justify-end gap-2">
          <HubButton variant="outline" size="md" onClick={onClose}>
            Cancel
          </HubButton>
          <HubButton variant="gradient" size="md" disabled={!axes || !!problem} onClick={() => void run()}>
            {axes && !problem ? `Run ${total} run${total === 1 ? "" : "s"}` : "Run sweep"}
          </HubButton>
        </div>
      </>
    );
  }

  return (
    <>
      <ul className="max-h-48 space-y-1 overflow-y-auto text-xs" aria-label="Sweep progress">
        {planned.map((values, i) => {
          const result = results[i];
          const label = result?.status ? result.status.replace(/_/g, " ") : result?.issues ? "could not start" : active === i ? "running…" : "waiting";
          return (
            <li key={i} className="flex items-center gap-2">
              <Dot tone={result?.status ? (STATUS_TONE[result.status] ?? "neutral") : result?.issues ? "danger" : active === i ? "accent" : "neutral"} glow={active === i} />
              <span className="font-mono">{describeValues(values)}</span>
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
          {stopped && <Callout tone="warn">The sweep was stopped, so the remaining runs did not happen.</Callout>}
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

/** Runs the pipeline over several values of one or more parameters and lines the results up. */
export function SweepDialog({ open, onOpenChange, projectId, parameters, start, hasIncrementalStep }: SweepDialogProps) {
  // While a sweep runs the dialog stays open: closing it would leave runs going with nothing to stop them.
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !(busy && !next) && onOpenChange(next)}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Sweep parameters</DialogTitle>
          <DialogDescription>Run this pipeline with several values of one or more parameters, then compare what each run produced.</DialogDescription>
        </DialogHeader>
        {hasIncrementalStep && (
          <p role="note" className="rounded-md border border-hub-warn/40 bg-hub-warn/10 px-3 py-2 text-xs text-foreground">
            This pipeline has a &ldquo;New Rows&rdquo; step, which passes on only what arrived since the last successful run. The first run of a sweep uses those rows up, so the later runs find nothing new and the steps after it are
            skipped. Sweep a pipeline without that step, or expect only the first run to have data.
          </p>
        )}
        <SweepForm
          projectId={projectId}
          parameters={parameters}
          start={async (axes, hooks) => {
            setBusy(true);
            try {
              return await start(axes, hooks);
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
