// A run as the Explorer reports it: what was run, on which runtime, how it went, and the one line
// the dock says about it. Pure, so the dock and the tests share it.

import type { RunEpoch } from "@/lib/studio/runConsole";
import { formatDuration } from "../datahub/ui/format";
import { isErrorLine } from "./termLines";

export type RunnerId = "tfjs" | "python" | "js";

export const RUNNER_LABEL: Record<RunnerId, string> = {
  tfjs: "TF.js",
  python: "Python",
  js: "JavaScript",
};

/** One piece of a run's output: a printed line, or a figure the code drew. */
export type OutputEntry = { kind: "line"; text: string } | { kind: "figure"; data: string; mime: string };

export interface LastRun {
  /** Counts up with every run, so a view can tell its run from an earlier one. */
  id: number;
  runner: RunnerId;
  command: string;
  file: string;
  startedAt: number;
  finishedAt: number | null;
  stopped: boolean;
}

export type RunOutcome = "running" | "complete" | "error" | "stopped";

export function runOutcome(run: LastRun, lines: string[]): RunOutcome {
  if (run.finishedAt === null) return "running";
  if (run.stopped || lines.some((line) => line.includes("Stopped by user"))) return "stopped";
  if (lines.some(isErrorLine)) return "error";
  return "complete";
}

export function outputLines(entries: OutputEntry[]): string[] {
  return entries.flatMap((entry) => (entry.kind === "line" ? [entry.text] : []));
}

/** The Python modules a run could not import ("No module named 'numpy'"), top-level names, once each. */
export function missingModules(lines: string[]): string[] {
  const found = new Set<string>();
  for (const line of lines) {
    for (const match of line.matchAll(/No module named ['"]([\w.]+)['"]/g)) found.add(match[1].split(".")[0]);
  }
  return [...found];
}

// Where a module's import name and its package's name differ, for the common ones.
const PIP_NAMES: Record<string, string> = {
  sklearn: "scikit-learn",
  PIL: "pillow",
  cv2: "opencv-python",
  yaml: "pyyaml",
  bs4: "beautifulsoup4",
  skimage: "scikit-image",
};

/** The package that provides an importable module. */
export function pipNameFor(module: string): string {
  return PIP_NAMES[module] ?? module;
}

const metric = (value: number) => String(Number(value.toPrecision(4)));

export interface NextRun {
  /** The file Run would run; null when no file is open. */
  file: string | null;
  /** What it would run on — "TF.js", "Pyodide", "Jupyter · Kaggle" — or null when nothing can run it. */
  runtime: string | null;
}

/** The dock's one line: packages being installed, the run in progress, how the last one ended, or
 *  what Run will do. */
export function dockStatus({
  run,
  lines,
  epochs,
  next,
  installing = [],
  now = Date.now(),
}: {
  run: LastRun | null;
  lines: string[];
  epochs: RunEpoch[];
  next: NextRun;
  /** Python packages pip is installing right now. */
  installing?: string[];
  now?: number;
}): { text: string; tone: "idle" | "busy" | "bad" } {
  if (installing.length > 0) return { text: `pip install ${installing.join(" ")} · the terminal shows the progress`, tone: "busy" };
  if (run && run.finishedAt === null) {
    const latest = epochs[epochs.length - 1];
    if (latest) {
      const parts = [run.command, `epoch ${latest.epoch}${latest.totalEpochs ? ` / ${latest.totalEpochs}` : ""}`];
      if (latest.loss !== undefined) parts.push(`loss ${metric(latest.loss)}`);
      if (latest.valLoss !== undefined) parts.push(`val_loss ${metric(latest.valLoss)}`);
      if (latest.accuracy !== undefined) parts.push(`acc ${metric(latest.accuracy)}`);
      return { text: parts.join(" · "), tone: "busy" };
    }
    let last: string | undefined;
    for (let i = lines.length - 1; i >= 0 && last === undefined; i--) if (lines[i].trim() && !lines[i].startsWith("$ ")) last = lines[i];
    return { text: last ? `${run.command} · ${last}` : `${run.command} · ${formatDuration(now - run.startedAt)}`, tone: "busy" };
  }
  if (run) {
    const took = run.finishedAt ? ` · ${formatDuration(run.finishedAt - run.startedAt)}` : "";
    const outcome = runOutcome(run, lines);
    if (outcome === "stopped") return { text: `stopped · ${run.command}${took}`, tone: "idle" };
    if (outcome === "error") return { text: `ended with an error · ${run.command}${took}`, tone: "bad" };
    return { text: `run complete · ${run.command}${took}`, tone: "idle" };
  }
  if (!next.file) return { text: "ready, open a file, and Run executes it here", tone: "idle" };
  if (!next.runtime) return { text: `ready: Run takes .js, .ts, .py and .ipynb files; type a command for anything else`, tone: "idle" };
  return { text: `ready: Run executes ${next.file} on ${next.runtime}`, tone: "idle" };
}
