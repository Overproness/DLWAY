import { useRef, useState, useCallback, useEffect } from "react";

export type TFJSStatus = "loading" | "ready" | "running" | "error";

export interface ResourceStats {
  numTensors: number;
  numBytes: number;
  numDataBuffers: number;
  numBytesInGPU: number;
  numBytesInGPUAllocated: number;
  numBytesInGPUFree: number;
  backend: string;
  unreliable: boolean;
}

interface RunOptions {
  onOutput: (text: string, level?: string) => void;
  onError: (text: string) => void;
  onDone: () => void;
}

export function useTFJS() {
  const workerRef = useRef<Worker | null>(null);
  const [status, setStatus] = useState<TFJSStatus>("loading");
  const callbacksRef = useRef<Map<string, RunOptions>>(new Map());
  const runIdCounter = useRef(0);
  const [backendInfo, setBackendInfo] = useState<string>("");
  const [resourceStats, setResourceStats] = useState<ResourceStats | null>(null);

  const attachWorker = useCallback((worker: Worker) => {
    worker.onmessage = (e) => {
      const { type, text, id, level, data } = e.data;

      if (type === "ready") {
        setStatus("ready");
        return;
      }
      if (type === "init-error") {
        setStatus("error");
        return;
      }
      if (type === "status") {
        setBackendInfo(text);
        return;
      }
      if (type === "resource-stats") {
        setResourceStats(data as ResourceStats);
        return;
      }

      const cb = id ? callbacksRef.current.get(id) : null;

      if (type === "output") {
        if (cb) {
          cb.onOutput(text, level);
        } else {
          callbacksRef.current.forEach((callbacks) => {
            callbacks.onOutput(text, level);
          });
        }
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

    worker.onerror = (e) => {
      console.error("TF.js worker error:", e);
      setStatus("error");
    };
  }, []);

  const spawnWorker = useCallback(() => {
    try {
      const worker = new Worker("/tfjs-worker.js");
      workerRef.current = worker;
      attachWorker(worker);
    } catch (err) {
      console.error("Failed to create TF.js worker:", err);
      setStatus("error");
    }
  }, [attachWorker]);

  useEffect(() => {
    setStatus("loading");
    spawnWorker();
    return () => {
      workerRef.current?.terminate();
    };
  }, [spawnWorker]);

  const runCode = useCallback(
    (code: string, options: RunOptions, isTypeScript = false, filename = "script.js"): string => {
      if (!workerRef.current) {
        options.onError("TF.js worker not initialized");
        options.onDone();
        return "";
      }
      const id = String(++runIdCounter.current);
      callbacksRef.current.set(id, options);
      setStatus("running");
      workerRef.current.postMessage({ type: "run", code, id, isTypeScript, filename });
      return id;
    },
    []
  );

  // Arbitrary user code runs inside an eval'd AsyncFunction in the worker with
  // no cooperative cancellation hook, so the only reliable way to stop a run
  // mid-flight is to kill the worker outright and spin up a fresh one.
  const stop = useCallback(() => {
    workerRef.current?.terminate();
    callbacksRef.current.forEach((cb) => {
      cb.onError("Stopped by user.");
      cb.onDone();
    });
    callbacksRef.current.clear();
    setBackendInfo("");
    setResourceStats(null);
    setStatus("loading");
    spawnWorker();
  }, [spawnWorker]);

  return { status, runCode, backendInfo, resourceStats, stop };
}
