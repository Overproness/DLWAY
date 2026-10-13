export type JobKind =
  | "import"
  | "extract"
  | "convert"
  | "profile"
  | "transform"
  | "export"
  | "sync"
  | "gc"
  | "archive"
  | "pipelineStep"
  | "researchStage"
  | "ocr"
  | "explain"
  | "tune";

/** Jobs whose work lives in the memory of the page that started them (the rows it holds, the closures that report back), so one cannot be re-run from its saved record: after a reload
 *  it is gone and is started again from the screen that offered it. */
export const LIVE_WORK_KINDS: ReadonlySet<JobKind> = new Set<JobKind>(["explain", "tune"]);

export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";

export type JobProgressUnit = "rows" | "bytes" | "files" | "steps";

export interface JobProgress {
  /** 0-100; absent means indeterminate (spinner, not a bar). */
  pct?: number;
  unit: JobProgressUnit;
  done: number;
  total?: number;
  /** Short human label for the current phase, e.g. "Indexing…" — ImportQueueStatus's old role. */
  stage?: string;
  /** Bytes moved so far, independent of `unit` — a file-count job can still report bytes. */
  bytesDone?: number;
  bytesTotal?: number;
  /** Filled by the runner from successive bytesDone samples; absent while warming up. */
  bytesPerSec?: number;
  etaSec?: number;
}

export interface JobErrorInfo {
  message: string;
  retryable: boolean;
  /** A pipeline step's failure that can pass by itself; the run retries it (not the same as `retryable`, which re-queues a job by hand). */
  transient?: boolean;
}

export interface JobLogEntry {
  timestamp: number;
  level: "info" | "warn" | "error";
  message: string;
}

export const JOB_LOG_RING_SIZE = 200;

export interface Job {
  id: string;
  projectId: string;
  kind: JobKind;
  title: string;
  state: JobState;
  /** Higher runs first among queued jobs. */
  priority: number;
  progress: JobProgress;
  /** The work can be paused (it stops starting new pieces and finishes the one it is in). */
  pausable?: boolean;
  /** "pausing": a pause is asked for and the running piece is finishing. "paused": the work is waiting. Absent: not paused. */
  pause?: "pausing" | "paused";
  error?: JobErrorInfo;
  attempts: number;
  logs: JobLogEntry[];
  resultRefs?: Record<string, unknown>;
  /** Handler-specific, JSON-serializable — e.g. { fileName, formatId } for an import job. */
  input: unknown;
  createdAt: number;
  updatedAt: number;
}

export interface JobContext {
  job: Job;
  signal: AbortSignal;
  report(progress: Partial<JobProgress>): void;
  log(level: JobLogEntry["level"], message: string): void;
}

/** Returns resultRefs to store on the job, or void. Throwing (other than via an aborted signal)
 *  marks the job failed with the thrown message. */
export type JobHandler = (ctx: JobContext) => Promise<Record<string, unknown> | void>;
