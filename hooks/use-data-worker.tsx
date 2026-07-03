// hooks/use-data-worker.ts

import { useRef, useState, useCallback, useEffect } from "react";
import type { RowIndex } from "@/lib/dataHub/types"; // adjust path if needed

interface PendingTask {
  resolve: (data: any) => void;
  reject: (err: Error) => void;
  /** Optional progress callback for chunked operations */
  _onProgress?: (rowsIndexed: number) => void;
}

export function useDataWorker() {
  const workerRef = useRef<Worker | null>(null);
  const [ready, setReady] = useState(false);
  const pendingRef = useRef<Map<string, PendingTask>>(new Map());
  const idCounter = useRef(0);

  useEffect(() => {
    const worker = new Worker("/data-worker.js");
    workerRef.current = worker;

    worker.onmessage = (e) => {
      const { type, id, data, text, progress } = e.data;

      if (type === "ready") {
        setReady(true);
        return;
      }

      const pending = id ? pendingRef.current.get(id) : null;
      if (!pending) return;

      if (type === "result") {
        pending.resolve(data);
        pendingRef.current.delete(id);
      } else if (type === "progress") {
        // For chunked parsing, we may receive incremental progress updates.
        pending._onProgress?.(progress);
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

  // ---------- existing helpers (unchanged) ----------

  const parseFile = useCallback(
    (
      text: string,
      type: "csv" | "tsv",
    ): Promise<{ headers: string[]; rows: (string | number)[][] }> => {
      return new Promise((resolve, reject) => {
        if (!workerRef.current) {
          reject(new Error("Data worker not ready"));
          return;
        }
        const id = String(++idCounter.current);
        pendingRef.current.set(id, { resolve, reject });
        workerRef.current.postMessage({
          type: type === "csv" ? "parse-csv" : "parse-tsv",
          text,
          id,
        });
      });
    },
    [],
  );


const indexFile = useCallback(
  (file: File): Promise<RowIndex> => {
    return new Promise((resolve, reject) => {
      if (!workerRef.current) {
        console.error('[useDataWorker] Worker not ready');
        reject(new Error("Data worker not ready"));
        return;
      }
      const id = String(++idCounter.current);
      pendingRef.current.set(id, { resolve, reject });
      
      // This will throw if [file] is still there
      workerRef.current.postMessage(
        { type: "index-file", file, id },
        // [file], // ← remove this
      );
    });
  },
  [],
);
  return { ready, parseFile, indexFile };
}