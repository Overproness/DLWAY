"use client";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { describePendingWrite, describeWrite } from "@/lib/pipelines/data/databaseWrite";
import { createApprovalQueue, setWriteApprovalHandler } from "@/lib/pipelines/runtime/writeApprovals";

/**
 * The question a pipeline asks before it writes to a database: what it is about to do, to which table, and — depending on the connection's write mode — a click, the table's name
 * typed out, or "apply exactly what the dry run showed". Mounted once, in Studio; steps reach it through the handler registered in lib/pipelines/runtime/writeApprovals.ts.
 */
export function WriteApprovalDialog() {
  const queue = useMemo(() => createApprovalQueue(), []);
  const pending = useSyncExternalStore(
    queue.subscribe,
    () => JSON.stringify(queue.pending().map((p) => p.id)),
    () => "[]",
  );
  // `pending` is a snapshot of which questions are waiting; the first of them is the one on screen.
  const first = pending === "[]" ? undefined : queue.pending()[0];
  // What was typed belongs to one question: a new question starts with an empty box.
  const [typedFor, setTypedFor] = useState({ id: "", text: "" });
  const typed = typedFor.id === first?.id ? typedFor.text : "";

  useEffect(() => {
    setWriteApprovalHandler(queue.request);
    return () => setWriteApprovalHandler(null);
  }, [queue]);

  const request = first?.request;
  const needsTyping = request?.requirement === "typed";
  const typedRight = !needsTyping || typed === request?.confirmationText;
  // Without a dry run only the row count is known; with one, the server has counted what would be added, replaced and removed.
  const sentence = request ? (request.preview ? describeWrite(request.kind, request.preview, request.table, true) : describePendingWrite(request.kind, request.rows, request.table)) : "";

  return (
    <AlertDialog open={!!first} onOpenChange={(open) => !open && first && queue.answer(first.id, { approved: false })}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{request?.requirement === "dryrun" ? "Apply this write?" : "Write to a database?"}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2 text-sm">
              <p>
                A pipeline is about to change <strong>{request?.table}</strong> on <strong>{request?.connectionName}</strong>.
              </p>
              <p>
                {request?.preview ? "The dry run, this same write inside a transaction that was rolled back, so nothing changed, found: " : "What it will do: "}
                <strong>{sentence}</strong>
              </p>
              {request?.kind === "replace" && <p className="text-destructive">This empties the table first. If the write fails, the old rows are still there; if it succeeds, they are gone.</p>}
              {needsTyping && (
                <div className="space-y-1">
                  <p>
                    To confirm, type the table&rsquo;s name: <code className="rounded bg-muted px-1">{request?.confirmationText}</code>
                  </p>
                  <Input
                    autoFocus
                    value={typed}
                    onChange={(e) => first && setTypedFor({ id: first.id, text: e.target.value })}
                    placeholder={request?.confirmationText}
                    className="h-8 text-sm"
                    aria-label="Type the table's name to confirm"
                  />
                </div>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Don&rsquo;t write</AlertDialogCancel>
          <button
            type="button"
            disabled={!typedRight}
            className={buttonVariants({ variant: request?.kind === "replace" ? "destructive" : "default" })}
            onClick={() => first && queue.answer(first.id, { approved: true, ...(needsTyping ? { typed } : {}) })}
          >
            {request?.requirement === "dryrun" ? "Apply exactly this" : "Write the rows"}
          </button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
