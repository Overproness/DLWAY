"use client";

// The builder's three dialogs: how training runs, a model in and out as JSON, and the check before
// a run that is likely to struggle.

import { useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Download, FileUp } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatBytes, formatCompact } from "../datahub/ui/format";
import { HubButton, Pill, Segmented } from "../datahub/ui/hub";
import { CopyButton, Switch, TextInput } from "../research/kit";
import { isImageManifest } from "./datasetHints";
import { nodeTitle } from "./nodeMeta";
import type { ModelEstimate } from "./resourceEstimator";
import type { BuilderNodeData, RuntimeTarget, SharedDataset, TrainingSettings } from "./types";
import { LayerBadge, MicroLabel } from "./ui";
import type { GraphProblem } from "./validation";

const SHELL = "gap-0 overflow-hidden rounded-[14px] border-border bg-background p-0 sm:rounded-[14px]";

function Header({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-b border-border/70 px-5 pb-3.5 pt-4 pr-12">
      <DialogTitle className="font-display text-[15px] font-semibold tracking-tight">{title}</DialogTitle>
      <DialogDescription className="mt-1 text-[12.5px] leading-snug text-muted-foreground">{children}</DialogDescription>
    </div>
  );
}

function Footer({ children }: { children: ReactNode }) {
  return <div className="flex items-center justify-end gap-2 border-t border-border/70 px-5 py-3">{children}</div>;
}

// ─── Training settings ──────────────────────────────────────────────────────

const BATCH_SIZES = [16, 32, 64, 128];
const CHECKPOINTS: { value: number; label: string }[] = [
  { value: 0, label: "Off" },
  { value: 1, label: "Every epoch" },
  { value: 5, label: "Every 5" },
  { value: 10, label: "Every 10" },
];

function positiveInt(text: string): number | null {
  const value = Math.floor(Number(text));
  return text.trim() !== "" && Number.isFinite(value) && value >= 1 ? value : null;
}

/** A whole number ≥ 1 that can be cleared and retyped; what is stored is always a valid number. */
function CountInput({ id, value, onChange, disabled, className }: { id?: string; value: number; onChange: (value: number) => void; disabled?: boolean; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <TextInput
      id={id}
      type="number"
      min={1}
      step={1}
      disabled={disabled}
      value={draft ?? String(value)}
      onChange={(event) => {
        setDraft(event.target.value);
        const parsed = positiveInt(event.target.value);
        if (parsed !== null) onChange(parsed);
      }}
      onBlur={() => setDraft(null)}
      className={cn("font-mono text-[12px]", className)}
    />
  );
}

function SwitchRow({ id, label, hint, checked, onChange, disabled }: { id: string; label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <label htmlFor={id} className="min-w-0">
        <span className="block text-[12.5px] text-foreground/90">{label}</span>
        {hint && <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">{hint}</span>}
      </label>
      <Switch id={id} checked={checked} onChange={onChange} disabled={disabled} />
    </div>
  );
}

/** What the generated code does with these settings, in the order it does it. Each sentence
 *  follows a branch of the generators (tfCodeGenerator.ts, pythonCodeGenerator.ts), which differ by
 *  runtime and by the kind of dataset bound. */
function trainingPlan(training: TrainingSettings, dataset: SharedDataset | null, runtimeTarget: RuntimeTarget, classical: string | null): string[] {
  const name = training.modelName.trim() || "my-model";
  const remote = runtimeTarget === "remote";
  const split = !!dataset?.headers.includes("split");
  const images = !!dataset && isImageManifest(dataset);

  if (classical) {
    const plan = [`${classical} is a classical algorithm: it is fitted once, with the settings on its own layer. Epochs, batch size, shuffling, early stopping and checkpoints do not apply to it.`];
    if (!dataset) plan.push("No dataset is bound yet — it needs one to fit.");
    else if (split) plan.push(`${dataset.name} has a split column: the “train” rows are fitted, and every other row evaluates the result.`);
    return plan;
  }

  const plan = [`Trains for ${training.epochs} ${training.epochs === 1 ? "epoch" : "epochs"} in batches of ${training.batchSize}${training.shuffle ? ", shuffling the training rows every epoch" : ", taking the rows in order"}.`];
  // Whether a validation loss exists decides what early stopping watches.
  let validates = false;
  if (!dataset) {
    plan.push(remote ? "No dataset is bound. The script stops with an error until one is." : "No dataset is bound, so the code falls back to a demo on 500 random samples in two classes. Bind a dataset to train on real data.");
  } else if (remote && images) {
    plan.push("A remote kernel cannot read an image dataset; the script stops with an error. Use the browser runtime for images.");
  } else if (remote) {
    validates = true;
    plan.push(split ? `${dataset.name} has a split column: the “train” rows are trained on and every other row validates each epoch.` : `${dataset.name} has no split column, so 20% of its rows are held out for validation.`);
  } else if (images) {
    plan.push(`${split ? "The images marked “train” are" : "Every image is"} trained on, batch by batch. There is no validation pass.`);
  } else if (dataset.queryBacked) {
    plan.push(`${dataset.name} is streamed from its database in pages of 1,000 rows. There is no validation pass.`);
  } else {
    validates = true;
    plan.push(
      split
        ? `${dataset.name} has a split column: “train” rows are trained on, “val” rows validate each epoch, and “test” rows are held out for one evaluation at the end.`
        : `${dataset.name} has no split column, so 20% of its rows are held out for validation. A PrepFlow Dataset Split step controls the split.`,
    );
  }
  if (training.earlyStoppingEnabled) {
    plan.push(`Stops early once the ${validates ? "validation" : "training"} loss has gone ${training.earlyStoppingPatience} ${training.earlyStoppingPatience === 1 ? "epoch" : "epochs"} without improving${remote ? ", and keeps the best weights" : ""}.`);
  }
  if (training.checkpointFrequency > 0) {
    const every = training.checkpointFrequency === 1 ? "every epoch" : `every ${training.checkpointFrequency} epochs`;
    plan.push(remote ? `Saves the weights to ${name}.checkpoint.weights.h5 ${every}, on the kernel.` : `Writes a rolling checkpoint for “${name}” ${every}.`);
  }
  if (training.resume) {
    plan.push(remote ? `Loads ${name}.checkpoint.weights.h5 first, when it exists.` : `Starts from the last checkpoint of “${name}” when one exists. Only the weights come back — the optimizer starts fresh, so this is a warm start.`);
  }
  plan.push(
    remote
      ? `Saves the trained model to ${name}.keras on the kernel.`
      : `Saves the trained model as “${name}”. ${training.checkpointFrequency > 0 ? "Checkpoints and the model go" : "It goes"} to the project folder on disk; with no folder open, the run skips the save and says so.`,
  );
  return plan;
}

interface TrainingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  training: TrainingSettings;
  setTraining: (patch: Partial<TrainingSettings>) => void;
  dataset: SharedDataset | null;
  runtimeTarget: RuntimeTarget;
  /** The classical algorithm on the canvas, when the graph is one: these settings do not reach it. */
  classical: string | null;
  onShowCode: () => void;
}

export function TrainingDialog({ open, onOpenChange, training, setTraining, dataset, runtimeTarget, classical, onShowCode }: TrainingDialogProps) {
  const customBatch = !BATCH_SIZES.includes(training.batchSize);
  const off = classical !== null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(SHELL, "max-w-[820px]")}>
        <Header title="Training settings">How the generated code fits the model. Changes apply to the next run and are saved with the graph.</Header>
        <div className="grid max-h-[min(70vh,560px)] grid-cols-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
          <div className="space-y-5 px-5 py-4">
            <label className="flex flex-col gap-1.5">
              <MicroLabel>Model name</MicroLabel>
              <TextInput value={training.modelName} onChange={(event) => setTraining({ modelName: event.target.value })} placeholder="my-model" spellCheck={false} className="font-mono text-[12px]" />
              <span className="text-[11.5px] leading-snug text-muted-foreground">Names the saved model and its checkpoints.</span>
            </label>

            {off && (
              <p className="rounded-lg border border-border bg-foreground/[0.03] px-3 py-2 text-[12px] leading-snug text-muted-foreground">
                The settings below shape a neural network’s training loop. {classical} has none, so they are off.
              </p>
            )}

            <div className={cn("grid grid-cols-[110px_minmax(0,1fr)] gap-4", off && "opacity-50")}>
              <label className="flex flex-col gap-1.5">
                <MicroLabel>Epochs</MicroLabel>
                <CountInput value={training.epochs} onChange={(epochs) => setTraining({ epochs })} disabled={off} />
              </label>
              <div className="flex flex-col gap-1.5">
                <MicroLabel>Batch size</MicroLabel>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span role="radiogroup" aria-label="Batch size" className="flex flex-wrap gap-1">
                    {BATCH_SIZES.map((size) => (
                      <Pill key={size} role="radio" aria-checked={training.batchSize === size} active={training.batchSize === size} disabled={off} onClick={() => setTraining({ batchSize: size })} className="font-mono">
                        {size}
                      </Pill>
                    ))}
                  </span>
                  <label className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                    other
                    <CountInput value={training.batchSize} onChange={(batchSize) => setTraining({ batchSize })} disabled={off} className={cn("h-7 w-[72px]", !customBatch && "text-muted-foreground")} />
                  </label>
                </div>
              </div>
            </div>

            <SwitchRow id="training-shuffle" label="Shuffle every epoch" checked={training.shuffle} onChange={(shuffle) => setTraining({ shuffle })} disabled={off} />

            <div className="space-y-3">
              <SwitchRow
                id="training-early-stopping"
                label="Early stopping"
                hint="Stop when the loss stops improving, instead of running every epoch."
                checked={training.earlyStoppingEnabled}
                onChange={(earlyStoppingEnabled) => setTraining({ earlyStoppingEnabled })}
                disabled={off}
              />
              {training.earlyStoppingEnabled && !off && (
                <label className="flex items-center gap-2 text-[12px] text-foreground/85">
                  Patience
                  <CountInput value={training.earlyStoppingPatience} onChange={(earlyStoppingPatience) => setTraining({ earlyStoppingPatience })} className="h-7 w-[72px]" />
                  <span className="text-muted-foreground">epochs with no improvement</span>
                </label>
              )}
            </div>

            <div className={cn("space-y-3", off && "opacity-50")}>
              <div className="flex flex-col gap-1.5">
                <MicroLabel>Checkpoints</MicroLabel>
                <span role="radiogroup" aria-label="Checkpoints" className="flex flex-wrap gap-1">
                  {CHECKPOINTS.map((option) => (
                    <Pill
                      key={option.value}
                      role="radio"
                      aria-checked={training.checkpointFrequency === option.value}
                      active={training.checkpointFrequency === option.value}
                      disabled={off}
                      onClick={() => setTraining({ checkpointFrequency: option.value })}
                    >
                      {option.label}
                    </Pill>
                  ))}
                </span>
              </div>
              <SwitchRow
                id="training-resume"
                label="Resume from the last checkpoint"
                hint="A warm start for this model name: weights are restored, the optimizer is not."
                checked={training.resume}
                onChange={(resume) => setTraining({ resume })}
                disabled={off}
              />
            </div>
          </div>

          <div className="border-t border-border/70 bg-foreground/[0.02] px-5 py-4 md:border-l md:border-t-0">
            <MicroLabel>What the code will do</MicroLabel>
            <ol className="mt-3 space-y-2.5">
              {trainingPlan(training, dataset, runtimeTarget, classical).map((step, index) => (
                <li key={index} className="flex gap-2.5 text-[12.5px] leading-snug text-foreground/85">
                  <span aria-hidden className="mt-[1px] grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-primary/[0.12] font-mono text-[10px] font-semibold text-primary">
                    {index + 1}
                  </span>
                  <span className="min-w-0">{step}</span>
                </li>
              ))}
            </ol>
            <HubButton variant="text" size="sm" className="mt-4" onClick={onShowCode}>
              See it in the generated code
            </HubButton>
          </div>
        </div>
        <Footer>
          <HubButton variant="solid" onClick={() => onOpenChange(false)}>
            Done
          </HubButton>
        </Footer>
      </DialogContent>
    </Dialog>
  );
}

// ─── JSON ───────────────────────────────────────────────────────────────────

export type JsonMode = "export" | "import";

interface JsonDialogProps {
  mode: JsonMode | null;
  onModeChange: (mode: JsonMode | null) => void;
  /** The current model as JSON, read when the Export tab is shown. */
  exportJson: () => string;
  fileName: string;
  canImport: boolean;
  /** Loads a model; returns what is wrong with the text, or null once it is on the canvas. */
  onImport: (text: string) => string | null;
  /** Adds a model's layers to what is on the canvas, as a paste does; same return. */
  onAdd: (text: string) => string | null;
}

const TEXTAREA = "h-[320px] w-full resize-none rounded-[10px] border border-border bg-background px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-foreground outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/15";

export function JsonDialog({ mode, onModeChange, exportJson, fileName, canImport, onImport, onAdd }: JsonDialogProps) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const exported = mode === "export" ? exportJson() : "";

  const download = () => {
    const url = URL.createObjectURL(new Blob([exported], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  };

  const load = (how: (text: string) => string | null) => {
    const problem = how(text);
    setError(problem);
    if (!problem) {
      setText("");
      onModeChange(null);
    }
  };

  return (
    <Dialog open={mode !== null} onOpenChange={(open) => !open && onModeChange(null)}>
      <DialogContent className={cn(SHELL, "max-w-[680px]")}>
        <Header title="Model JSON">The layers and connections on the canvas, as a file you can keep, share or load back.</Header>
        <div className="px-5 py-4">
          <Segmented<JsonMode>
            value={mode ?? "export"}
            onChange={(next) => {
              setError(null);
              onModeChange(next);
            }}
            options={[
              { value: "export", label: "Export" },
              { value: "import", label: "Import", disabled: !canImport, title: canImport ? undefined : "The canvas is read-only right now" },
            ]}
            className="mb-3 w-fit"
          />
          {mode === "import" ? (
            <>
              <textarea
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  setError(null);
                }}
                aria-label="Model JSON to import"
                aria-invalid={!!error}
                spellCheck={false}
                placeholder={'Paste a model here, or choose a file.\n\n{\n  "version": "1.0",\n  "nodes": [ … ],\n  "connections": [ … ]\n}'}
                className={cn(TEXTAREA, error && "border-hub-danger/60")}
              />
              {error ? (
                <p role="alert" className="mt-2 flex items-start gap-1.5 text-[12px] leading-snug text-foreground/90">
                  <AlertTriangle aria-hidden className="mt-[2px] h-3.5 w-3.5 shrink-0 text-hub-danger" />
                  {error}
                </p>
              ) : (
                <p className="mt-2 text-[11.5px] text-muted-foreground">Load model replaces what is on the canvas; Add to canvas keeps it and sets these layers down beside it. Undo takes either back.</p>
              )}
            </>
          ) : (
            <div className="relative">
              <textarea readOnly value={exported} aria-label="Model JSON" spellCheck={false} className={TEXTAREA} />
              <CopyButton text={exported} label="Copy JSON" className="absolute right-2.5 top-2.5" />
            </div>
          )}
        </div>
        <Footer>
          {mode === "import" ? (
            <>
              <input
                ref={file}
                type="file"
                accept=".json,application/json"
                aria-label="Choose a model JSON file"
                tabIndex={-1}
                className="sr-only"
                onChange={(event) => {
                  const chosen = event.target.files?.[0];
                  event.target.value = "";
                  if (!chosen) return;
                  void chosen.text().then((content) => {
                    setText(content);
                    setError(null);
                  });
                }}
              />
              <HubButton onClick={() => file.current?.click()}>
                <FileUp aria-hidden className="h-3 w-3" />
                Choose file
              </HubButton>
              <span className="flex-1" />
              <HubButton onClick={() => onModeChange(null)}>Cancel</HubButton>
              <HubButton disabled={!text.trim()} onClick={() => load(onAdd)} title="Keep what is on the canvas and add these layers to it">
                Add to canvas
              </HubButton>
              <HubButton variant="solid" disabled={!text.trim()} onClick={() => load(onImport)}>
                Load model
              </HubButton>
            </>
          ) : (
            <>
              <HubButton onClick={download}>
                <Download aria-hidden className="h-3 w-3" />
                Download {fileName}
              </HubButton>
              <span className="flex-1" />
              <HubButton variant="solid" onClick={() => onModeChange(null)}>
                Done
              </HubButton>
            </>
          )}
        </Footer>
      </DialogContent>
    </Dialog>
  );
}

// ─── Before training ────────────────────────────────────────────────────────

interface PreTrainDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  nodes: BuilderNodeData[];
  estimate: ModelEstimate | null;
  problems: GraphProblem[];
  runtimeTarget: RuntimeTarget;
  /** Nothing is bound, so the run would not train on real data. */
  noDataset: boolean;
  canEdit: boolean;
  onApplyFix: (problem: GraphProblem) => void;
  onShowLayer: (id: string) => void;
  onShowProblems: () => void;
  onTrain: () => void;
}

/** Asked before a run with something against it: a problem in the graph that a run would trip
 *  over, no dataset, or a model heavy enough that the runtime may not manage. A problem with a
 *  one-step repair can be repaired here; otherwise it shows where to look and leaves the choice. */
export function PreTrainDialog({ open, onOpenChange, nodes, estimate, problems, runtimeTarget, noDataset, canEdit, onApplyFix, onShowLayer, onShowProblems, onTrain }: PreTrainDialogProps) {
  const errors = problems.filter((problem) => problem.severity === "error" || problem.fails);
  const cannotGenerate = errors.some((problem) => problem.id === "codegen");
  const heavy = (estimate?.warnings.length ?? 0) > 0;
  const clear = errors.length === 0 && !heavy && !noDataset;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const heaviest = estimate
    ? [...estimate.perLayerParams.entries()]
        .filter(([id, layer]) => layer.params > 0 && byId.has(id))
        .sort((a, b) => b[1].params - a[1].params)
        .slice(0, 3)
    : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(SHELL, "max-w-[560px]")}>
        <Header title={errors.length > 0 ? "This graph has problems" : noDataset ? "No dataset is bound" : heavy ? "This is a heavy model" : "Ready to train"}>
          {errors.length > 0
            ? "Training may fail or build something other than what the canvas shows."
            : noDataset
              ? "There is nothing real to train on yet."
              : heavy
                ? `It may be slow, or run out of memory, ${runtimeTarget === "remote" ? "on the attached kernel" : "in this browser"}.`
                : "What was in the way has been repaired."}
        </Header>
        <div className={cn("max-h-[min(60vh,460px)] space-y-4 overflow-y-auto px-5 py-4", clear && "hidden")}>
          {noDataset && (
            <p className="flex items-start gap-2 text-[12.5px] leading-snug text-foreground/90">
              <AlertTriangle aria-hidden className="mt-[2px] h-3.5 w-3.5 shrink-0 text-hub-warn" />
              <span>
                {runtimeTarget === "remote"
                  ? "Without a dataset the generated script stops with an error."
                  : "Without a dataset the generated code trains on 500 random samples in two classes — a smoke test that only fits a model with a flat Input and a 2-unit output."}{" "}
                Choose a dataset in the header to train on real data.
              </span>
            </p>
          )}
          {errors.length > 0 && (
            <ul className="space-y-1.5">
              {errors.slice(0, 5).map((problem) => (
                <li key={problem.id} className="flex items-start gap-2 text-[12.5px] leading-snug text-foreground/90">
                  <AlertTriangle aria-hidden className={cn("mt-[2px] h-3.5 w-3.5 shrink-0", problem.severity === "error" ? "text-hub-danger" : "text-hub-warn")} />
                  <span className="min-w-0 flex-1">{problem.message}</span>
                  {problem.fix && canEdit && (
                    <HubButton size="xs" variant="outline" onClick={() => onApplyFix(problem)}>
                      {problem.fix.label}
                    </HubButton>
                  )}
                  {problem.nodeId && (
                    <HubButton
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        onShowLayer(problem.nodeId!);
                        onOpenChange(false);
                      }}
                    >
                      Show layer
                    </HubButton>
                  )}
                </li>
              ))}
              {errors.length > 5 && <li className="pl-[22px] text-[12px] text-muted-foreground">and {errors.length - 5} more</li>}
            </ul>
          )}

          {heavy && estimate && (
            <>
              <ul className="space-y-1.5">
                {estimate.warnings.map((warning, index) => (
                  <li key={index} className="flex items-start gap-2 text-[12.5px] leading-snug text-foreground/90">
                    <AlertTriangle aria-hidden className="mt-[2px] h-3.5 w-3.5 shrink-0 text-hub-warn" />
                    {warning}
                  </li>
                ))}
              </ul>
              <dl className="grid grid-cols-2 gap-2">
                <div className="rounded-[9px] border border-border px-3 py-2">
                  <dt>
                    <MicroLabel>Parameters</MicroLabel>
                  </dt>
                  <dd className="mt-0.5 font-mono text-sm text-foreground">{estimate.totalParams.toLocaleString()}</dd>
                </div>
                <div className="rounded-[9px] border border-border px-3 py-2">
                  <dt>
                    <MicroLabel>Training memory</MicroLabel>
                  </dt>
                  <dd className="mt-0.5 font-mono text-sm text-foreground">~{formatBytes(estimate.estimatedVRAMBytes)}</dd>
                </div>
              </dl>
              {heaviest.length > 0 && (
                <div>
                  <MicroLabel>Where the weight is</MicroLabel>
                  <ul className="mt-2 space-y-1">
                    {heaviest.map(([id, layer]) => {
                      const node = byId.get(id)!;
                      return (
                        <li key={id} className="flex items-center gap-2.5 rounded-lg border border-border px-2.5 py-1.5">
                          <LayerBadge type={node.type} size={22} />
                          <span className="min-w-0 flex-1 truncate text-[12.5px] text-foreground/90">{nodeTitle(node)}</span>
                          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                            {formatCompact(layer.params)} · {Math.round((layer.params / Math.max(1, estimate.totalParams)) * 100)}%
                          </span>
                          <HubButton
                            size="xs"
                            variant="ghost"
                            onClick={() => {
                              onShowLayer(id);
                              onOpenChange(false);
                            }}
                          >
                            Show layer
                          </HubButton>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-2 text-[11.5px] leading-snug text-muted-foreground">Fewer units or filters in these layers, or a smaller batch size, lowers what a run needs.</p>
                </div>
              )}
            </>
          )}
        </div>
        <Footer>
          {errors.length > 0 && (
            <HubButton
              onClick={() => {
                onShowProblems();
                onOpenChange(false);
              }}
            >
              Review problems
            </HubButton>
          )}
          <span className="flex-1" />
          <HubButton onClick={() => onOpenChange(false)}>Cancel</HubButton>
          {/* Once everything raised here has been repaired, this is simply Train. */}
          <HubButton
            variant={clear ? "gradient" : "outline"}
            disabled={cannotGenerate}
            title={cannotGenerate ? "No training code can be generated from this graph" : undefined}
            onClick={() => {
              onOpenChange(false);
              onTrain();
            }}
          >
            {clear ? "Train" : "Train anyway"}
          </HubButton>
        </Footer>
      </DialogContent>
    </Dialog>
  );
}
