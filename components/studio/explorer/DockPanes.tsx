"use client";

// What the dock's tabs show. Each is handed what it needs; the Explorer owns the state.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { AlertTriangle, Check, Download, Eraser, Info, Loader2, XCircle } from "lucide-react";
import type { RunEpoch } from "@/lib/studio/runConsole";
import { cn } from "@/lib/utils";
import { formatDuration, plural } from "../datahub/ui/format";
import { Callout, HubButton, ProgressBar, StatBox, Tag, hubInputClass } from "../datahub/ui/hub";
import { MicroLabel } from "../builder/ui";
import { RunChart, formatMetric, type ChartSeries } from "../builder/RunChart";
import { baseName, parentPath } from "./files";
import { RUNNER_LABEL, missingModules, pipNameFor, runOutcome, type LastRun, type OutputEntry } from "./run";
import { lineTone, renderLine, visibleTerminalLines } from "./termLines";
import { FileIcon } from "./FileIcon";
import { PaneMessage, QuietIconButton } from "./ui";

/** Follows new lines, unless the person scrolled up to read something. Returns the log's ref, its
 *  scroll handler, and `follow` for content that grows after it renders (an image as it loads). A
 *  tuple, not an object: a ref inside a returned object reads as a ref during render to the React lint. */
function useStickToBottom<T extends HTMLElement>(dependency: unknown): readonly [RefObject<T | null>, () => void, () => void] {
  const ref = useRef<T>(null);
  const pinned = useRef(true);
  const follow = useCallback(() => {
    const element = ref.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, []);
  // `dependency` is the signal that there is more to show.
  useEffect(() => follow(), [dependency, follow]);
  const onScroll = useCallback(() => {
    const element = ref.current;
    if (element) pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
  }, []);
  return [ref, onScroll, follow] as const;
}

// ─── Terminal ───────────────────────────────────────────────────────────────

export function TerminalPane({
  lines,
  mode,
  input,
  inputRef,
  onInput,
  onKeyDown,
  onClear,
}: {
  lines: string[];
  /** The shell, or a Python REPL waiting for a line or for the rest of a block. */
  mode: { kind: "shell" } | { kind: "repl"; continuation: boolean; runtime: string };
  input: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onInput: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onClear: () => void;
}) {
  const shown = useMemo(() => visibleTerminalLines(lines), [lines]);
  const [logRef, onLogScroll] = useStickToBottom<HTMLDivElement>(lines);
  const prompt = mode.kind === "repl" ? (mode.continuation ? "..." : ">>>") : "$";
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="absolute right-2 top-1.5 z-10 flex items-center gap-1">
        {mode.kind === "repl" && <Tag tone="success">Python · {mode.runtime} · exit() to leave</Tag>}
        <QuietIconButton label="Clear the terminal" onClick={onClear} className="bg-background/80 backdrop-blur-sm">
          <Eraser className="h-3.5 w-3.5" />
        </QuietIconButton>
      </div>
      <div
        ref={logRef}
        onScroll={onLogScroll}
        role="log"
        aria-label="Terminal output"
        onMouseUp={() => {
          // A click puts the cursor in the prompt; a drag that selects text is left alone.
          if (!window.getSelection()?.toString()) inputRef.current?.focus();
        }}
        className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words px-4 pb-1 pt-2.5 font-mono text-[12px] leading-[1.6]"
      >
        {shown.length === 0 && <p className="text-muted-foreground/80">A shell for this project: node or python a file, pip install a package, ls, cat, help lists it all.</p>}
        {shown.map(({ line, index }) => (
          <div key={index} className={lineTone(line)}>
            {renderLine(line)}
          </div>
        ))}
      </div>
      <label className="flex h-9 shrink-0 items-center gap-2 border-t border-border/60 px-4">
        <span aria-hidden className={cn("font-mono text-[12px] font-semibold", mode.kind === "repl" ? "text-hub-success" : "text-primary")}>
          {prompt}
        </span>
        <input
          ref={inputRef}
          value={input}
          onChange={(event) => onInput(event.target.value)}
          onKeyDown={onKeyDown}
          aria-label={mode.kind === "repl" ? "Python input" : "Terminal command"}
          placeholder={mode.kind === "repl" ? "" : "Type a command, help lists them"}
          spellCheck={false}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-foreground outline-none placeholder:text-muted-foreground/60"
        />
      </label>
    </div>
  );
}

// ─── Output ─────────────────────────────────────────────────────────────────

export interface InstallOffer {
  /** Where packages go: "Pyodide" or the kernel's name. */
  runtime: string;
  remote: boolean;
  requirements: boolean;
  busy: boolean;
  onInstall: (packages: string[]) => void;
  onInstallRequirements: () => void;
}

export function OutputPane({ entries, run, onClear, install }: { entries: OutputEntry[]; run: LastRun | null; onClear: () => void; install?: InstallOffer | null }) {
  const lines = useMemo(() => entries.flatMap((entry) => (entry.kind === "line" ? [entry.text] : [])), [entries]);
  // A Python run that stopped on an import says which packages it needs; installing them is a click away.
  const missing = useMemo(() => (run?.runner === "python" && run.finishedAt !== null ? missingModules(lines) : []), [run, lines]);
  const packages = missing.map(pipNameFor);
  // Figures are numbered in the order the run drew them.
  const figureNumbers = useMemo(() => {
    let count = 0;
    return entries.map((entry) => (entry.kind === "figure" ? ++count : 0));
  }, [entries]);
  const [logRef, onLogScroll, followLog] = useStickToBottom<HTMLDivElement>(entries.length);
  if (!run && entries.length === 0) {
    return (
      <PaneMessage title="Nothing has run yet">
        Run executes the file that is open. Its printed output and the figures it draws appear here. A command typed in the terminal shows its output there.
      </PaneMessage>
    );
  }
  const outcome = run ? runOutcome(run, lines) : null;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2.5 border-b border-border/60 px-4">
        <MicroLabel>Output</MicroLabel>
        {run && (
          <>
            <span className="min-w-0 truncate font-mono text-[11.5px] text-foreground/90" title={run.command}>
              {run.command}
            </span>
            <Tag tone="neutral">{RUNNER_LABEL[run.runner]}</Tag>
            {outcome === "running" ? (
              <span className="flex items-center gap-1 font-mono text-[10.5px] text-primary">
                <Loader2 aria-hidden className="h-3 w-3 animate-spin" /> running
              </span>
            ) : (
              <span className={cn("font-mono text-[10.5px]", outcome === "error" ? "text-hub-danger" : outcome === "stopped" ? "text-hub-warn" : "text-hub-success")}>
                {outcome === "error" ? "ended with an error" : outcome === "stopped" ? "stopped" : "complete"}
                {run.finishedAt && ` · ${formatDuration(run.finishedAt - run.startedAt)}`}
              </span>
            )}
          </>
        )}
        <span className="flex-1" />
        <QuietIconButton label="Clear the output" onClick={onClear}>
          <Eraser className="h-3.5 w-3.5" />
        </QuietIconButton>
      </div>
      {install && packages.length > 0 && (
        <div className="shrink-0 border-b border-border/60 px-4 py-2">
          <Callout
            tone="warn"
            actions={
              install.busy ? (
                <span className="flex items-center gap-1.5 font-mono text-[11px] text-primary" aria-live="polite">
                  <Loader2 aria-hidden className="h-3 w-3 animate-spin" /> installing, the terminal shows the progress
                </span>
              ) : (
                <>
                  <HubButton size="sm" variant="outline" onClick={() => install.onInstall(packages)}>
                    Install {packages.join(", ")}
                  </HubButton>
                  {install.requirements && (
                    <HubButton size="sm" variant="ghost" onClick={install.onInstallRequirements}>
                      Install requirements.txt
                    </HubButton>
                  )}
                </>
              )
            }
          >
            <span className="font-mono text-[12px]">{missing.join(", ")}</span> {missing.length === 1 ? "is" : "are"} not installed {install.remote ? `on ${install.runtime}` : "in this browser's Python"}.{" "}
            <span className="text-muted-foreground">{install.remote ? "Packages stay on the kernel." : "Installed packages last until the page reloads."} Then run again.</span>
          </Callout>
        </div>
      )}
      <div ref={logRef} onScroll={onLogScroll} role="log" aria-label="Run output" className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words px-4 py-2.5 font-mono text-[12px] leading-[1.6]">
        {entries.map((entry, index) => {
          if (entry.kind === "line") {
            return (
              <div key={index} className={lineTone(entry.text)}>
                {renderLine(entry.text)}
              </div>
            );
          }
          const figureIndex = figureNumbers[index];
          const source = `data:${entry.mime};base64,${entry.data}`;
          return (
            <figure key={index} className="my-2 inline-block max-w-full rounded-[10px] border border-border bg-white p-2 align-top font-sans">
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL the run produced */}
              <img src={source} alt={`Figure ${figureIndex} from the run`} onLoad={followLog} className="block max-h-[360px] max-w-full" />
              <figcaption className="mt-1.5 flex items-center justify-between gap-3 px-0.5 text-[11px] text-neutral-500">
                <span>Figure {figureIndex}</span>
                <a href={source} download={`figure-${figureIndex}.png`} className="inline-flex items-center gap-1 font-medium text-neutral-700 hover:underline">
                  <Download aria-hidden className="h-3 w-3" /> PNG
                </a>
              </figcaption>
            </figure>
          );
        })}
      </div>
    </div>
  );
}

// ─── Metrics ────────────────────────────────────────────────────────────────

function seriesOf(epochs: RunEpoch[], train: "loss" | "accuracy", validation: "valLoss" | "valAccuracy"): ChartSeries[] {
  const points = (key: "loss" | "accuracy" | "valLoss" | "valAccuracy") =>
    epochs.flatMap((epoch) => (epoch[key] === undefined ? [] : [{ epoch: epoch.epoch, value: epoch[key] }])).sort((a, b) => a.epoch - b.epoch);
  return [
    { key: "train", points: points(train) },
    { key: "validation", points: points(validation) },
  ];
}

export function MetricsPane({ epochs, run, height }: { epochs: RunEpoch[]; run: LastRun | null; height: number }) {
  if (epochs.length === 0) {
    return (
      <PaneMessage title="No training metrics yet">
        A run that prints its epochs: <span className="font-mono text-foreground/85">Epoch 3/20 … loss: 0.41</span>, as Keras and the TF.js template do, or reports them with{" "}
        <span className="font-mono text-foreground/85">dlway.reportMetrics()</span> is charted here as it trains.
      </PaneMessage>
    );
  }
  const loss = seriesOf(epochs, "loss", "valLoss");
  const accuracy = seriesOf(epochs, "accuracy", "valAccuracy");
  const hasAccuracy = accuracy.some((entry) => entry.points.length > 0);
  const latest = epochs[epochs.length - 1];
  const running = run !== null && run.finishedAt === null;
  let remaining: string | null = null;
  if (running && latest.at && latest.totalEpochs && run && epochs.length > 0 && latest.epoch < latest.totalEpochs) {
    remaining = formatDuration(((latest.at - run.startedAt) / epochs.length) * (latest.totalEpochs - latest.epoch));
  }
  const chartHeight = Math.max(90, height - 70);
  return (
    <div className="flex h-full min-h-0">
      <div className="flex w-[210px] shrink-0 flex-col gap-2 overflow-y-auto border-r border-border/60 p-3">
        <StatBox label="Epoch" value={`${latest.epoch}${latest.totalEpochs ? ` / ${latest.totalEpochs}` : ""}`} />
        {latest.loss !== undefined && <StatBox label="Loss" value={`${formatMetric(latest.loss)}${latest.valLoss !== undefined ? ` · val ${formatMetric(latest.valLoss)}` : ""}`} />}
        {latest.accuracy !== undefined && <StatBox label="Accuracy" value={`${formatMetric(latest.accuracy)}${latest.valAccuracy !== undefined ? ` · val ${formatMetric(latest.valAccuracy)}` : ""}`} />}
        {latest.totalEpochs ? (
          <div className="px-0.5 pt-1">
            <ProgressBar pct={(latest.epoch / latest.totalEpochs) * 100} />
            <p className="mt-1 font-mono text-[10.5px] text-muted-foreground">{running ? (remaining ? `about ${remaining} left` : "training…") : "finished"}</p>
          </div>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-1 divide-x divide-border/60 overflow-x-auto">
        <section aria-label="Loss" className="min-w-[240px] flex-1 px-4 py-3">
          <MicroLabel>Loss</MicroLabel>
          <div className="mt-1.5">
            <RunChart metric="loss" series={loss} height={chartHeight} />
          </div>
        </section>
        {hasAccuracy && (
          <section aria-label="Accuracy" className="min-w-[240px] flex-1 px-4 py-3">
            <MicroLabel>Accuracy</MicroLabel>
            <div className="mt-1.5">
              <RunChart metric="accuracy" series={accuracy} height={chartHeight} />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

// ─── Problems ───────────────────────────────────────────────────────────────

export interface Problem {
  path: string;
  line: number;
  col: number;
  message: string;
  severity: "error" | "warning" | "info";
  source?: string;
}

export function ProblemsPane({ problems, onOpen }: { problems: Problem[]; onOpen: (problem: Problem) => void }) {
  const groups = useMemo(() => {
    const byFile = new Map<string, Problem[]>();
    for (const problem of problems) {
      const list = byFile.get(problem.path);
      if (list) list.push(problem);
      else byFile.set(problem.path, [problem]);
    }
    return [...byFile.entries()];
  }, [problems]);

  if (problems.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <span className="grid h-8 w-8 place-items-center rounded-full border border-hub-success/45 bg-hub-success/[0.1] text-hub-success">
          <Check aria-hidden className="h-4 w-4" strokeWidth={2.5} />
        </span>
        <p className="text-[12.5px] font-medium text-foreground">No problems in the open files</p>
        <p className="max-w-[66ch] text-[11.5px] leading-relaxed text-muted-foreground">
          JavaScript and TypeScript are checked by the editor as you type; Python is checked for syntax by the browser&apos;s Python runtime. Files are checked once they have been opened.
        </p>
      </div>
    );
  }
  return (
    <div className="h-full overflow-y-auto py-1">
      {groups.map(([path, list]) => (
        <section key={path} aria-label={path}>
          <div className="flex items-center gap-2 px-4 pb-1 pt-2">
            <FileIcon path={path} />
            <span className="text-[12px] font-medium text-foreground">{baseName(path)}</span>
            {parentPath(path) && <span className="font-mono text-[10.5px] text-muted-foreground">{parentPath(path)}</span>}
            <span className="font-mono text-[10.5px] text-muted-foreground/80">{list.length}</span>
          </div>
          <ul>
            {list.map((problem, index) => (
              <li key={index}>
                <button type="button" onClick={() => onOpen(problem)} className="flex w-full items-start gap-2.5 py-1 pl-10 pr-4 text-left transition-colors hover:bg-foreground/[0.04]">
                  {problem.severity === "error" ? (
                    <XCircle aria-label="Error" className="mt-[2px] h-3.5 w-3.5 shrink-0 text-hub-danger" />
                  ) : problem.severity === "warning" ? (
                    <AlertTriangle aria-label="Warning" className="mt-[2px] h-3.5 w-3.5 shrink-0 text-hub-warn" />
                  ) : (
                    <Info aria-label="Note" className="mt-[2px] h-3.5 w-3.5 shrink-0 text-primary" />
                  )}
                  <span className="min-w-0 flex-1 text-[12px] leading-snug text-foreground/90">{problem.message}</span>
                  <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                    {problem.source ? `${problem.source} · ` : ""}Ln {problem.line}, Col {problem.col}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ─── Packages ───────────────────────────────────────────────────────────────

export interface PipPackage {
  name: string;
  state: "installing" | "installed" | "failed";
}

export interface NpmPackage {
  name: string;
  version: string;
}

function InstallField({ placeholder, disabled, busy, onInstall, label }: { placeholder: string; disabled: boolean; busy: boolean; onInstall: (names: string[]) => void; label: string }) {
  const [value, setValue] = useState("");
  const submit = () => {
    const names = value.split(/[\s,]+/).filter(Boolean);
    if (names.length === 0) return;
    onInstall(names);
    setValue("");
  };
  return (
    <div className="flex items-center gap-1.5">
      <input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") submit();
        }}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={label}
        spellCheck={false}
        className={cn(hubInputClass, "h-8 py-0")}
      />
      <HubButton size="md" variant="outline" disabled={disabled || !value.trim()} busy={busy} onClick={submit}>
        Install
      </HubButton>
    </div>
  );
}

export function PackagesPane({
  python,
  npm,
}: {
  python: {
    runtime: string;
    remote: boolean;
    ready: boolean;
    unavailable: string | null;
    busy: boolean;
    packages: PipPackage[];
    requirements: boolean;
    onInstall: (names: string[]) => void;
    onInstallRequirements: () => void;
  };
  npm: { packages: NpmPackage[]; installing: boolean; packageJson: boolean; onInstall: (names: string[]) => void; onInstallAll: () => void };
}) {
  return (
    <div className="grid h-full min-h-0 grid-cols-1 divide-y divide-border/60 overflow-y-auto md:grid-cols-2 md:divide-x md:divide-y-0">
      <section aria-label="Python packages" className="flex min-h-0 flex-col gap-2.5 px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <MicroLabel>Python · pip</MicroLabel>
          <span className="font-mono text-[10.5px] text-muted-foreground">into {python.remote ? `the kernel · ${python.runtime}` : "Pyodide, in this browser"}</span>
        </div>
        <InstallField label="Python package to install" placeholder="numpy scikit-learn" disabled={!python.ready || python.busy} busy={python.busy} onInstall={python.onInstall} />
        {python.unavailable && <p className="text-[11.5px] text-hub-warn">{python.unavailable}</p>}
        {python.requirements && (
          <HubButton size="sm" variant="ghost" className="self-start" disabled={!python.ready || python.busy} onClick={python.onInstallRequirements}>
            Install requirements.txt
          </HubButton>
        )}
        <div className="min-h-0">
          {python.packages.length === 0 ? (
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
              {python.remote ? "Packages install with pip on the attached kernel and stay there." : "Pyodide installs pure-Python wheels and the packages it ships with. They last until the page reloads."} Progress is printed in the terminal.
            </p>
          ) : (
            <ul className="space-y-0.5">
              {python.packages.map((pkg) => (
                <li key={pkg.name} className="flex items-center gap-2 font-mono text-[11.5px]">
                  {pkg.state === "installing" ? <Loader2 aria-hidden className="h-3 w-3 animate-spin text-primary" /> : pkg.state === "installed" ? <Check aria-hidden className="h-3 w-3 text-hub-success" /> : <XCircle aria-hidden className="h-3 w-3 text-hub-danger" />}
                  <span className="text-foreground/90">{pkg.name}</span>
                  <span className="text-muted-foreground">{pkg.state === "installing" ? "installing…" : pkg.state === "installed" ? "installed this session" : "failed, see the terminal"}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      <section aria-label="npm packages" className="flex min-h-0 flex-col gap-2.5 px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <MicroLabel>JavaScript · npm</MicroLabel>
          <span className="font-mono text-[10.5px] text-muted-foreground">recorded, not downloaded</span>
        </div>
        <InstallField label="npm package to record" placeholder="lodash" disabled={npm.installing} busy={npm.installing} onInstall={npm.onInstall} />
        {npm.packageJson && (
          <HubButton size="sm" variant="ghost" className="self-start" disabled={npm.installing} onClick={npm.onInstallAll}>
            npm install from package.json
          </HubButton>
        )}
        <p className="text-[11.5px] leading-relaxed text-muted-foreground">
          The browser sandbox gives <span className="font-mono text-foreground/85">require()</span> TensorFlow.js and the project&apos;s own files; other npm packages are listed here but not fetched.
        </p>
        {npm.packages.length > 0 && (
          <ul className="space-y-0.5">
            {npm.packages.map((pkg) => (
              <li key={pkg.name} className="flex items-center gap-2 font-mono text-[11.5px]">
                <span className="text-foreground/90">{pkg.name}</span>
                <span className="text-muted-foreground">{pkg.version}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-auto font-mono text-[10.5px] text-muted-foreground/80">{plural(npm.packages.length, "package")} recorded this session</p>
      </section>
    </div>
  );
}
