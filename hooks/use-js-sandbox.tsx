import { useRef, useState, useCallback, useEffect } from "react";
import { runtimeWorkerUrl } from "@/lib/ai/runtime-assets";
import type { DataHubCell } from "@/lib/dataHub/types";

export type JSSandboxStatus = "loading" | "ready" | "running" | "error";

interface RunOptions {
  onOutput: (text: string) => void;
  onError: (text: string) => void;
  onDone: () => void;
}

export function useJSSandbox() {
  const workerRef = useRef<Worker | null>(null);
  const [status, setStatus] = useState<JSSandboxStatus>("loading");
  const callbacksRef = useRef<Map<string, RunOptions>>(new Map());
  const runIdCounter = useRef(0);

  const spawnWorker = useCallback(() => {
    try {
      const worker = new Worker(runtimeWorkerUrl("/js-sandbox-worker.js"));
      workerRef.current = worker;

      worker.onmessage = (e) => {
        const { type, text, id } = e.data;

        if (type === "ready") {
          setStatus("ready");
          return;
        }

        const cb = id ? callbacksRef.current.get(id) : null;

        if (type === "output") {
          if (cb) cb.onOutput(text);
        } else if (type === "error") {
          if (cb) cb.onError(text);
        } else if (type === "done") {
          setStatus("ready");
          if (cb) {
            cb.onDone();
            callbacksRef.current.delete(id);
          }
        }
      };

      worker.onerror = () => {
        setStatus("error");
      };
    } catch {
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Starting the external worker also reports a synchronous creation failure.
    spawnWorker();
    return () => {
      workerRef.current?.terminate();
    };
  }, [spawnWorker]);

  const runCode = useCallback(
    (
      code: string,
      options: RunOptions,
      fileContents?: Record<string, string>,
      filename?: string,
      hubData?: Record<string, DataHubCell>[],
      dataHeaders?: string[],
      dataName?: string
    ): string => {
      if (!workerRef.current) {
        options.onError("JS sandbox worker not initialized");
        options.onDone();
        return "";
      }
      const id = String(++runIdCounter.current);
      callbacksRef.current.set(id, options);
      setStatus("running");
      workerRef.current.postMessage({
        type: "run",
        code,
        id,
        filename: filename || "script.js",
        fileContents: fileContents || {},
        hubData: hubData || [],
        dataHeaders: dataHeaders || [],
        dataName: dataName || "",
      });
      return id;
    },
    []
  );

  const stop = useCallback(() => {
    workerRef.current?.terminate();
    callbacksRef.current.forEach((cb) => {
      cb.onError("Stopped by user.");
      cb.onDone();
    });
    callbacksRef.current.clear();
    setStatus("loading");
    spawnWorker();
  }, [spawnWorker]);

  return { status, runCode, stop };
}
