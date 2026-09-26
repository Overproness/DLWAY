// Runs one code step's script in its OWN sandbox worker (the existing JS sandbox or Pyodide worker),
// spawned for the step and terminated when it ends — and the moment the step is cancelled or times
// out, since a running script has no cooperative cancellation. Speaks those workers' existing
// postMessage protocols (see public/js-sandbox-worker.js and public/pyodide-worker.js) rather than
// adding a third one; the PrepFlow "custom code" transform's shared workers can't be cancelled, which
// is why a pipeline step doesn't reuse them.
//
// A worker separates the script from the page; it is NOT a security boundary — the script can still
// make network requests and use as much CPU and memory as the browser allows.

export type CodeRuntime = "javascript" | "python";

export interface CodeWorkerLike {
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
  postMessage(message: unknown): void;
  terminate(): void;
}

export class CodeRunCancelled extends Error {
  constructor() {
    super("Cancelled.");
    this.name = "CodeRunCancelled";
  }
}

type Rows = Record<string, unknown>[];
/** What a script hands back: rows, or — for a step with several outputs — an object of rows by output name. */
export type CodeResult = Rows | Record<string, unknown>;

export interface CodeRunInput {
  runtime: CodeRuntime;
  /** The complete script to run (any preamble already added). */
  code: string;
  /** The entry file's name — a JavaScript script's relative `require()`s resolve from it. */
  filename?: string;
  /** Local files a JavaScript script may `require()`, by project path. */
  files?: Record<string, string>;
  /** npm packages (`name@1.2.3`) a JavaScript script may `require()`; the worker loads them before the script runs. */
  packages?: string[];
  /** Where each package (by its "name@1.2.3" entry) has already been loaded to and verified, when it is locked: the worker imports from
   *  these addresses instead of the CDN. */
  packageUrls?: Record<string, string>;
  /** The rows the script reads, or several tables by input name (the step has extra inputs). */
  rows: Rows | Record<string, Rows>;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Test seam: supply an in-memory worker instead of the real one. */
  workerFactory?: (runtime: CodeRuntime) => CodeWorkerLike;
  onOutput?: (text: string, level: "info" | "warn" | "error") => void;
}

const WORKER_URL: Record<CodeRuntime, string> = { javascript: "/js-sandbox-worker.js", python: "/pyodide-worker.js" };

function defaultWorker(runtime: CodeRuntime): CodeWorkerLike {
  return new Worker(WORKER_URL[runtime]) as unknown as CodeWorkerLike;
}

interface WorkerMessage {
  type?: string;
  id?: string;
  text?: string;
  data?: unknown;
}

function levelOf(text: string): "info" | "warn" | "error" {
  if (text.startsWith("[error]")) return "error";
  if (text.startsWith("[warn]")) return "warn";
  return "info";
}

/** Resolves to the rows the script produced. Rejects with the script's own error, a timeout message, or CodeRunCancelled. */
export function runCodeInWorker(input: CodeRunInput): Promise<CodeResult> {
  if (input.signal?.aborted) return Promise.reject(new CodeRunCancelled());

  return new Promise((resolve, reject) => {
    const worker = (input.workerFactory ?? defaultWorker)(input.runtime);
    const id = `code-${Math.random().toString(36).slice(2, 10)}`;
    let settled = false;
    let started = false;
    let result: CodeResult | null = null;
    let errorText: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      action();
    };
    const onAbort = () => finish(() => reject(new CodeRunCancelled()));
    input.signal?.addEventListener("abort", onAbort);

    // The clock starts when the script does, not while a Python runtime is still loading.
    const startRun = () => {
      if (started) return;
      started = true;
      timer = setTimeout(() => finish(() => reject(new Error(`The code didn't finish within ${Math.round(input.timeoutMs / 1000)} s and was stopped.`))), input.timeoutMs);
      worker.postMessage(
        input.runtime === "javascript"
          ? { type: "run", id, code: input.code, filename: input.filename, hubData: input.rows, fileContents: input.files, ...(input.packages?.length ? { packages: input.packages } : {}), ...(input.packageUrls ? { packageUrls: input.packageUrls } : {}) }
          : { type: "run", id, code: input.code, dataIn: input.rows, dataInName: "df", captureVar: "df" },
      );
    };

    worker.onerror = (event) => finish(() => reject(new Error(event.message ? `The code's worker failed: ${event.message}` : "The code's worker failed.")));
    worker.onmessage = (event) => {
      const m = (event.data ?? {}) as WorkerMessage;
      switch (m.type) {
        case "ready":
          startRun();
          return;
        case "init-error":
          finish(() => reject(new Error(`The ${input.runtime === "python" ? "Python" : "JavaScript"} runtime couldn't start: ${m.text ?? "unknown error"}`)));
          return;
        case "output":
          if (m.id === undefined || m.id === id) {
            const text = m.text ?? "";
            input.onOutput?.(text, levelOf(text));
          }
          return;
        case "result":
        case "data-result":
          if (m.id === id) result = Array.isArray(m.data) ? (m.data as Rows) : m.data !== null && typeof m.data === "object" ? (m.data as Record<string, unknown>) : [];
          return;
        case "error":
          // Python's stderr lines carry no run id; a script error always does.
          if (m.id === id) errorText ??= m.text ?? "The code failed.";
          else if (m.id === undefined && m.text) input.onOutput?.(m.text, "warn");
          return;
        case "done":
          if (m.id !== id) return;
          finish(() => {
            if (errorText !== null) reject(new Error(errorText));
            else if (result === null) reject(new Error(input.runtime === "javascript" ? "The code returned nothing — end it with `return rows;` (an array of row objects)." : "The code left `df` unset — assign the output rows (a list of dicts) to `df`."));
            else resolve(result);
          });
          return;
      }
    };
  });
}
