import { useRef, useState, useCallback, useEffect } from "react";

export type PyodideStatus = "loading" | "ready" | "running" | "error";

interface RunOptions {
  onOutput: (text: string) => void;
  onError: (text: string) => void;
  onImage?: (base64: string) => void;
  onDone: () => void;
}

export function usePyodide() {
  const workerRef = useRef<Worker | null>(null);
  const [status, setStatus] = useState<PyodideStatus>("loading");
  const callbacksRef = useRef<Map<string, RunOptions>>(new Map());
  const runIdCounter = useRef(0);

  const spawnWorker = useCallback(() => {
    const worker = new Worker("/pyodide-worker.js");
    workerRef.current = worker;

    worker.onmessage = (e) => {
      const { type, text, content, id } = e.data;

      if (type === "ready") {
        setStatus("ready");
        return;
      }
      if (type === "init-error") {
        setStatus("error");
        return;
      }

      const cb = id ? callbacksRef.current.get(id) : null;

      if (type === "output" && cb) {
        cb.onOutput(text);
      } else if (type === "error" && cb) {
        cb.onError(text);
      } else if (type === "image" && cb) {
        cb.onImage?.(content);
      } else if (type === "done") {
        setStatus("ready");
        if (cb) {
          cb.onDone();
          callbacksRef.current.delete(id);
        }
      }

      // Broadcast outputs without ID too (legacy worker messages)
      if (!id) {
        callbacksRef.current.forEach((callbacks) => {
          if (type === "output") callbacks.onOutput(text);
          else if (type === "error") callbacks.onError(text);
          else if (type === "image") callbacks.onImage?.(content);
        });
      }
    };

    worker.onerror = () => {
      setStatus("error");
    };
  }, []);

  useEffect(() => {
    spawnWorker();
    return () => {
      workerRef.current?.terminate();
    };
  }, [spawnWorker]);

  const runCode = useCallback(
    (code: string, options: RunOptions): string => {
      if (!workerRef.current) return "";
      const id = String(++runIdCounter.current);
      callbacksRef.current.set(id, options);
      setStatus("running");
      workerRef.current.postMessage({ type: "run", code, id });
      return id;
    },
    []
  );

  const installPackages = useCallback((packages: string[]): Promise<void> => {
    return new Promise((resolve) => {
      if (!workerRef.current) { resolve(); return; }
      const id = String(++runIdCounter.current);
      workerRef.current.postMessage({ type: "install", code: packages.join("\n"), id });
      const handler = (e: MessageEvent) => {
        if (e.data.type === "install-done" && e.data.id === id) {
          workerRef.current?.removeEventListener("message", handler);
          resolve();
        }
      };
      workerRef.current.addEventListener("message", handler);
    });
  }, []);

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

  return { status, runCode, installPackages, stop };
}
