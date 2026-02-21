import { useRef, useState, useCallback, useEffect } from "react";

export function useDataWorker() {
  const workerRef = useRef<Worker | null>(null);
  const [ready, setReady] = useState(false);
  const pendingRef = useRef<Map<string, { resolve: (data: any) => void; reject: (err: Error) => void }>>(new Map());
  const idCounter = useRef(0);

  useEffect(() => {
    const worker = new Worker("/data-worker.js");
    workerRef.current = worker;

    worker.onmessage = (e) => {
      const { type, id, data, text } = e.data;

      if (type === "ready") {
        setReady(true);
        return;
      }

      const pending = id ? pendingRef.current.get(id) : null;
      if (!pending) return;

      if (type === "result") {
        pending.resolve(data);
        pendingRef.current.delete(id);
      } else if (type === "error") {
        pending.reject(new Error(text));
        pendingRef.current.delete(id);
      }
    };

    worker.onerror = () => {
      setReady(false);
    };

    return () => {
      worker.terminate();
    };
  }, []);

  const parseFile = useCallback(
    (text: string, type: "csv" | "tsv"): Promise<{ headers: string[]; rows: (string | number)[][] }> => {
      return new Promise((resolve, reject) => {
        if (!workerRef.current) {
          reject(new Error("Data worker not ready"));
          return;
        }
        const id = String(++idCounter.current);
        pendingRef.current.set(id, { resolve, reject });
        workerRef.current.postMessage({ type: type === "csv" ? "parse-csv" : "parse-tsv", text, id });
      });
    },
    []
  );

  const preprocess = useCallback(
    (operation: string, headers: string[], rows: (string | number)[][]): Promise<{ headers: string[]; rows: (string | number)[][] }> => {
      return new Promise((resolve, reject) => {
        if (!workerRef.current) {
          reject(new Error("Data worker not ready"));
          return;
        }
        const id = String(++idCounter.current);
        pendingRef.current.set(id, { resolve, reject });
        workerRef.current.postMessage({ type: "preprocess", operation, headers, rows, id });
      });
    },
    []
  );

  return { ready, parseFile, preprocess };
}
