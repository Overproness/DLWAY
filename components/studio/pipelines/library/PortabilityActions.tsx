"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { HubButton } from "@/components/studio/datahub/ui/hub";
import type { ImportReport } from "@/lib/pipelines/portability/importDefinition";
import type { PipelineDefinition } from "@/lib/pipelines/types";

function downloadText(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** The pipeline as its export file's text (also what "View definition" shows), or a reason it can't be. */
async function definitionText(definition: PipelineDefinition): Promise<{ ok: true; text: string; fileName: string } | { ok: false; message: string }> {
  const { buildPipelineExport, serializePipelineExport, exportFileName } = await import("@/lib/pipelines/portability/exportDefinition");
  const built = await buildPipelineExport(definition.projectId, definition);
  if (!built.ok) return built;
  return { ok: true, text: serializePipelineExport(built.file), fileName: exportFileName(definition.name) };
}

/** Downloads the pipeline's definition file. */
export async function exportPipeline(definition: PipelineDefinition): Promise<void> {
  const result = await definitionText(definition);
  if (!result.ok) return void toast.error(result.message);
  downloadText(result.text, result.fileName);
  toast.success(`Exported "${definition.name}". The file names its datasets and models but doesn't contain them.`);
}

/** A read-only look at what would be exported: the pipeline as text. The visual editor stays the way to change it. */
export function DefinitionDialog({ definition, open, onOpenChange }: { definition: PipelineDefinition; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [state, setState] = useState<{ key: string; result: Awaited<ReturnType<typeof definitionText>> } | null>(null);
  // A different pipeline, or the same one saved since, is a different text.
  const key = `${definition.id}:${definition.updatedAt}`;

  // Read whenever the dialog is opened by the menu (Radix only reports changes the user makes, so this can't hang off onOpenChange).
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void definitionText(definition).then((result) => {
      if (!cancelled) setState({ key, result });
    });
    return () => {
      cancelled = true;
    };
  }, [open, definition, key]);
  const result = state?.key === key ? state.result : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{definition.name} — definition</DialogTitle>
          <DialogDescription>
            Read-only. This is exactly what Export writes: the steps, their settings and how they connect. Change a pipeline in the editor; the visual pipeline is the source of truth.
          </DialogDescription>
        </DialogHeader>
        {!result && <p className="text-xs text-muted-foreground">Reading…</p>}
        {result && !result.ok && <p className="text-xs text-destructive">{result.message}</p>}
        {result?.ok && (
          <>
            <pre aria-label="Pipeline definition" className="max-h-[50vh] overflow-auto rounded-md border border-border bg-background p-3 font-mono text-[11px] leading-snug">
              {result.text}
            </pre>
            <div className="flex justify-end gap-2">
              <HubButton
                variant="outline"
                size="sm"
                onClick={() => {
                  void navigator.clipboard.writeText(result.text).then(
                    () => toast.success("Copied."),
                    () => toast.error("Couldn't copy — select the text instead."),
                  );
                }}
              >
                Copy
              </HubButton>
              <HubButton variant="outline" size="sm" onClick={() => downloadText(result.text, result.fileName)}>
                Download
              </HubButton>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** "Import": picks a pipeline file and saves it as a new draft, then says what still needs attention. */
export function ImportPipelineButton({ projectId, onImported, onOpen }: { projectId: string; onImported: () => void; onOpen: (definitionId: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [report, setReport] = useState<ImportReport | null>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { importPipelineDefinition } = await import("@/lib/pipelines/portability/importDefinition");
      const result = await importPipelineDefinition(projectId, await file.text());
      if (!result.ok) return void toast.error(result.message);
      setReport(result.report);
      onImported();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't import that file.");
    } finally {
      if (input.current) input.current.value = ""; // so the same file can be chosen again
    }
  };

  return (
    <>
      <input ref={input} type="file" accept=".json,application/json" className="hidden" aria-label="Pipeline file to import" onChange={(e) => void handleFile(e.target.files?.[0])} />
      <button type="button" onClick={() => input.current?.click()} className="rounded-lg border border-border px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground">
        Import
      </button>
      <AlertDialog open={report !== null} onOpenChange={(open) => !open && setReport(null)}>
        <AlertDialogContent>
          {report && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Imported &ldquo;{report.definition.name}&rdquo;</AlertDialogTitle>
                <AlertDialogDescription>
                  {report.stepCount} step{report.stepCount === 1 ? "" : "s"}, saved as a draft in this project. Nothing is published, scheduled or run.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <div className="max-h-[45vh] space-y-3 overflow-y-auto text-xs">
                {report.missing.length > 0 && (
                  <div>
                    <p className="font-medium">Not in this project yet</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                      {report.missing.map((m, i) => (
                        <li key={i}>
                          Step &ldquo;{m.step}&rdquo; uses {m.assetType === "dataSource" ? "the dataset" : `the ${m.assetType}`} &ldquo;{m.name}&rdquo; — open the step and choose one from this project.
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {report.codeSteps.length > 0 && (
                  <div>
                    <p className="font-medium">Code needs your review</p>
                    <p className="mt-1 text-muted-foreground">
                      {report.codeSteps.length === 1 ? `Step “${report.codeSteps[0]}” runs` : `Steps ${report.codeSteps.map((s) => `“${s}”`).join(", ")} run`} code from the file. It won&rsquo;t run until you read it and trust it in the step&rsquo;s settings.
                    </p>
                  </div>
                )}
                {report.notes.length > 0 && (
                  <div>
                    <p className="font-medium">Also worth a look</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                      {report.notes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
              <AlertDialogFooter>
                <AlertDialogCancel>Stay here</AlertDialogCancel>
                <AlertDialogAction onClick={() => onOpen(report.definition.id)}>Open pipeline</AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
