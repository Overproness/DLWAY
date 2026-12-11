// The Web Studio's Python as the notebook editor sees it: Pyodide in a worker, or an attached Jupyter server.

import { useEffect, useMemo, useRef } from "react";
import type { usePyodide } from "@/hooks/use-pyodide";
import { fromCodePoints, toCodePoints, type KernelStatus, type NotebookKernel } from "@/lib/notebook/kernel";
import { connectionLabel } from "@/lib/runtime/jupyter/connection";
import { useRemoteRuntimeStore } from "@/lib/runtime/remoteRuntimeStore";

type Pyodide = ReturnType<typeof usePyodide>;

interface Local {
  notebook: Pyodide["notebook"];
  status: Pyodide["status"];
  stop: Pyodide["stop"];
}

/** A kernel for the notebook at `key`. `running` is told while a cell runs, so the Studio can show it. */
export function useNotebookKernel(key: string, local: Local): NotebookKernel {
  const listeners = useRef(new Set<() => void>());
  const latest = useRef(local);
  const busy = useRef(false);
  const used = useRef(false);
  const config = useRemoteRuntimeStore((s) => s.config);
  const remoteStatus = useRemoteRuntimeStore((s) => s.status);
  const remote = config !== null;

  useEffect(() => {
    latest.current = local;
  });
  useEffect(() => {
    listeners.current.forEach((listener) => listener());
  }, [local.status, remoteStatus, remote]);

  return useMemo<NotebookKernel>(() => {
    const notify = () => listeners.current.forEach((listener) => listener());
    const status = (): KernelStatus => {
      if (busy.current) return "busy";
      if (remote) {
        const state = useRemoteRuntimeStore.getState().status;
        return state === "ready" ? "idle" : state === "running" ? "busy" : state === "connecting" || state === "reconnecting" ? "starting" : "dead";
      }
      const state = latest.current.status;
      if (state === "error") return "dead";
      if (state === "loading") return used.current ? "starting" : "off";
      return state === "running" ? "busy" : "idle";
    };

    const runRemote = (code: string, onMessage: (type: string, content: Record<string, unknown>) => void) =>
      new Promise<void>((resolve) => {
        const fail = (text: string) => onMessage("error", { ename: "Error", evalue: text, traceback: [text] });
        useRemoteRuntimeStore.getState().execute(code, { onMessage, onOutput: () => {}, onError: fail, onDone: resolve }, 280_000);
      });

    return {
      async run(code, onMessage) {
        used.current = true;
        busy.current = true;
        notify();
        try {
          if (remote) await runRemote(code, onMessage);
          else await latest.current.notebook({ type: "nb-run", key, code }, onMessage);
        } finally {
          busy.current = false;
          notify();
        }
      },
      async complete(code, cursor) {
        const point = toCodePoints(code, cursor);
        if (remote) {
          const reply = await useRemoteRuntimeStore.getState().complete(code, point);
          return reply && { matches: reply.matches, start: fromCodePoints(code, reply.cursor_start), end: fromCodePoints(code, reply.cursor_end) };
        }
        if (latest.current.status !== "ready") return null;
        const reply = (await latest.current.notebook({ type: "nb-complete", key, code, cursor: point })) as { matches: string[]; types: string[]; start: number; end: number } | undefined;
        return reply ? { matches: reply.matches, types: reply.types, start: fromCodePoints(code, reply.start), end: fromCodePoints(code, reply.end) } : null;
      },
      interrupt() {
        if (remote) return useRemoteRuntimeStore.getState().interrupt();
        // Pyodide cannot be interrupted: its worker is replaced.
        if (busy.current) latest.current.stop();
      },
      async restart() {
        if (remote) return useRemoteRuntimeStore.getState().restart();
        if (busy.current) latest.current.stop();
        else await latest.current.notebook({ type: "nb-reset", key });
      },
      status,
      label: () => (config ? connectionLabel(config) : "Pyodide (in your browser)"),
      subscribe(listener) {
        listeners.current.add(listener);
        return () => {
          listeners.current.delete(listener);
        };
      },
    };
  }, [key, remote, config]);
}
