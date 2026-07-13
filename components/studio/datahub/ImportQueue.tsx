"use client";

import { Loader2, CheckCircle2, XCircle, X } from "lucide-react";

export type ImportQueueStatus =
  | "reading"
  | "indexing"
  | "extracting"
  | "parsing"
  | "done"
  | "error";

export interface ImportQueueItem {
  id: string;
  name: string;
  status: ImportQueueStatus;
  progressRows?: number;
  error?: string;
}

const STAGE_LABEL: Record<ImportQueueStatus, string> = {
  reading: "Reading…",
  indexing: "Indexing…",
  extracting: "Extracting…",
  parsing: "Parsing…",
  done: "Done",
  error: "Failed",
};

export function ImportQueue({
  items,
  onDismiss,
}: {
  items: ImportQueueItem[];
  onDismiss: (id: string) => void;
}) {
  if (!items.length) return null;

  return (
    <div className="absolute bottom-3 right-3 z-40 flex max-h-[60vh] w-72 flex-col gap-1.5 overflow-y-auto">
      {items.map((item) => (
        <div
          key={item.id}
          className="flex items-center gap-2 rounded-md border border-studio-border bg-studio-panel px-2.5 py-2 text-xs shadow-lg"
        >
          {item.status === "done" ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
          ) : item.status === "error" ? (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
          ) : (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{item.name}</p>
            <p className="truncate text-[10px] text-muted-foreground">
              {item.status === "error"
                ? (item.error ?? "Import failed")
                : (item.status === "indexing" || item.status === "parsing") && item.progressRows
                  ? `${STAGE_LABEL[item.status]} ${item.progressRows.toLocaleString()} rows`
                  : STAGE_LABEL[item.status]}
            </p>
          </div>
          {(item.status === "done" || item.status === "error") && (
            <button
              onClick={() => onDismiss(item.id)}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-muted"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
