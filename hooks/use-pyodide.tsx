import { useRef, useState, useCallback, useEffect } from "react";
import { runtimeWorkerUrl } from "@/lib/ai/runtime-assets";

export type PyodideStatus = "loading" | "ready" | "running" | "error";

export interface RunOptions {
  onOutput: (text: string) => void;
  onError: (text: string) => void;
  onImage?: (base64: string) => void;
  onDone: () => void;
}

interface InstallPackageOptions {
  onOutput?: (text: string) => void;
  onError?: (text: string) => void;
}

interface InstallPackagesResult {
  installed: string[];
}

export interface SyntaxCheckError {
  line: number;
  col: number;
  message: string;
}

export function usePyodide() {
  const workerRef = useRef<Worker | null>(null);
  const [status, setStatus] = useState<PyodideStatus>("loading");
  const callbacksRef = useRef<Map<string, RunOptions>>(new Map());
  const runIdCounter = useRef(0);
  /** Notebook requests waiting for their messages. */
  const notebookRef = useRef<Map<string, { onMessage: (type: string, content: Record<string, unknown>) => void; done: (result?: unknown) => void }>>(new Map());
  const readyRef = useRef<{ promise: Promise<boolean>; resolve: (ok: boolean) => void } | null>(null);

  const spawnWorker = useCallback(() => {
    const worker = new Worker(runtimeWorkerUrl("/pyodide-worker.js"));
    workerRef.current = worker;
    let resolve: (ok: boolean) => void = () => {};
    const promise = new Promise<boolean>((done) => {
      resolve = done;
    });
    readyRef.current = { promise, resolve };

    worker.onmessage = (e) => {
      const { type, text, content, id } = e.data;

      if (type === "nb-message") {
        notebookRef.current.get(id)?.onMessage(e.data.msgType, content);
        return;
      }
      if (type === "nb-done") {
        notebookRef.current.get(id)?.done(e.data.result);
        notebookRef.current.delete(id);
        return;
      }

      if (type === "ready") {
        setStatus("ready");
        resolve(true);
        return;
      }
      if (type === "init-error") {
        setStatus("error");
        resolve(false);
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
      resolve(false);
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

  const installPackages = useCallback(
    (
      packages: string[],
      options: InstallPackageOptions = {},
    ): Promise<InstallPackagesResult> => {
      return new Promise((resolve) => {
        if (!workerRef.current) {
          resolve({ installed: [] });
          return;
        }

        const id = String(++runIdCounter.current);
        const handler = (e: MessageEvent) => {
          if (e.data.id !== id) return;

          if (e.data.type === "output") {
            options.onOutput?.(e.data.text);
            return;
          }

          if (e.data.type === "error") {
            options.onError?.(e.data.text);
            return;
          }

          if (e.data.type === "install-done") {
            workerRef.current?.removeEventListener("message", handler);
            setStatus("ready");
            resolve({ installed: e.data.installed ?? packages });
          }
        };

        setStatus("running");
        workerRef.current.addEventListener("message", handler);
        workerRef.current.postMessage({
          type: "install",
          packages,
          code: packages.join("\n"),
          id,
        });
      });
    },
    []
  );

  // Syntax-only check, deliberately independent of `status` — it must stay
  // callable while status is "ready" without itself flipping status to
  // "running" (that would misleadingly suggest code is executing, and would
  // block a real Run from being gated on "ready" a moment later).
  const checkSyntax = useCallback(
    (code: string): Promise<SyntaxCheckError | null> => {
      return new Promise((resolve) => {
        if (!workerRef.current) {
          resolve(null);
          return;
        }
        const id = String(++runIdCounter.current);
        const handler = (e: MessageEvent) => {
          if (e.data.id !== id || e.data.type !== "syntax-check-result") return;
          workerRef.current?.removeEventListener("message", handler);
          resolve(e.data.error ?? null);
        };
        workerRef.current.addEventListener("message", handler);
        workerRef.current.postMessage({ type: "check-syntax", code, id });
      });
    },
    [],
  );

  /** Resolves true once the runtime can run code (at once if it already can), false if it could not start or was stopped first. */
  const whenReady = useCallback(() => readyRef.current?.promise ?? Promise.resolve(false), []);

  const stop = useCallback(() => {
    workerRef.current?.terminate();
    readyRef.current?.resolve(false);
    callbacksRef.current.forEach((cb) => {
      cb.onError("Stopped by user.");
      cb.onDone();
    });
    callbacksRef.current.clear();
    notebookRef.current.forEach((request) => {
      request.onMessage("error", { ename: "KeyboardInterrupt", evalue: "Stopped.", traceback: ["Stopped. Python was restarted, so variables are gone."] });
      request.done();
    });
    notebookRef.current.clear();
    setStatus("loading");
    spawnWorker();
  }, [spawnWorker]);

  /** A notebook request: run a cell, complete, or forget a notebook's variables. */
  const notebook = useCallback(
    async (
      message: { type: "nb-run" | "nb-complete" | "nb-reset"; key: string; code?: string; cursor?: number },
      onMessage: (type: string, content: Record<string, unknown>) => void = () => {},
    ): Promise<unknown> => {
      if (!(await (readyRef.current?.promise ?? Promise.resolve(false))) || !workerRef.current) {
        onMessage("error", { ename: "Error", evalue: "Python could not start.", traceback: ["Python could not start. Check the connection and try again."] });
        return undefined;
      }
      const id = `nb-${++runIdCounter.current}`;
      return new Promise((done) => {
        notebookRef.current.set(id, { onMessage, done });
        workerRef.current!.postMessage({ ...message, id });
      });
    },
    [],
  );

  return { status, runCode, installPackages, checkSyntax, stop, whenReady, notebook };
}
