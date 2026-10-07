"use client";

// Training from the builder. The Studio has one code runner — the Code editor's — so a run started
// here is handed to it, and what this view shows of the run is read from the shared run console
// (lib/studio/runConsole.ts). `active` is true only for a run this view started: that is the one
// whose graph should stay as it is until it ends.

import { useCallback, useState } from "react";
import { toast } from "sonner";
import { ensureRunner, getRunConsole, requestStopRun, runGeneratedCode, useRunConsole, type RunDataset, type RunExtras } from "@/lib/studio/runConsole";

const RUNNER_NAME = { tfjs: "TF.js", python: "Python" } as const;

export function useTrainingRun() {
  const run = useRunConsole();
  const [startedRunId, setStartedRunId] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  const active = startedRunId !== null && run.runId === startedRunId && run.running && run.finishedAt === null;

  /** Runs generated source on the runtime its file type names, reading `dataset` — the one the
   *  source was generated for — as its data. Resolves false, having said why, when the run could
   *  not start. */
  const start = useCallback(async (code: string, filename: string, dataset: RunDataset | null, extras?: RunExtras): Promise<boolean> => {
    const runner = filename.toLowerCase().endsWith(".py") ? "python" : "tfjs";
    setStarting(true);
    try {
      if (!(await ensureRunner(runner))) {
        toast.error(
          getRunConsole()[runner] === "error"
            ? `The ${RUNNER_NAME[runner]} runtime failed to load, so training could not start.`
            : `The ${RUNNER_NAME[runner]} runtime did not become ready in time. Try again in a moment.`,
        );
        return false;
      }
      const before = getRunConsole().runId;
      runGeneratedCode(code, filename, dataset, extras);
      const after = getRunConsole().runId;
      // The editor starts the run in the same tick, or says why it did not (a run already in flight).
      if (after === before) return false;
      setStartedRunId(after);
      return true;
    } finally {
      setStarting(false);
    }
  }, []);

  return { run, active, starting, start, stop: requestStopRun };
}

export type TrainingRun = ReturnType<typeof useTrainingRun>;
