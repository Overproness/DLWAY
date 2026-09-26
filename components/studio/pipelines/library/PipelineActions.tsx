"use client";
import { useState } from "react";
import { toast } from "sonner";
import { Copy, Download, FileJson, MoreHorizontal, Package, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { deleteDefinition, duplicateDefinition } from "@/lib/pipelines/definitions/revisionStore";
import type { PipelineDefinition } from "@/lib/pipelines/types";
import { DefinitionDialog, PackageDialog, exportPipeline } from "./PortabilityActions";

interface PipelineActionsProps {
  definition: PipelineDefinition;
  /** Called after a copy or a delete, so the library reloads its list. */
  onChanged: () => void;
}

/** The "⋯" menu on a pipeline in the library: make a copy, or delete it (after confirming). */
export function PipelineActions({ definition, onChanged }: PipelineActionsProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [packaging, setPackaging] = useState(false);

  const duplicate = async () => {
    const copy = await duplicateDefinition(definition.id, `${definition.name} (copy)`);
    if (!copy) return void toast.error("This pipeline has nothing saved to copy yet.");
    toast.success(`Created "${copy.name}" as an unpublished copy.`);
    onChanged();
  };

  const remove = async () => {
    const result = await deleteDefinition(definition.id);
    if (!result.ok) return void toast.error(result.reason);
    toast.success(`Deleted "${definition.name}".`);
    onChanged();
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`Actions for ${definition.name}`} className="rounded-md p-1 text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground" onClick={(e) => e.stopPropagation()}>
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem onSelect={() => void duplicate()}>
            <Copy className="mr-2 h-3.5 w-3.5" /> Duplicate
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setViewing(true)}>
            <FileJson className="mr-2 h-3.5 w-3.5" /> View definition
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void exportPipeline(definition)}>
            <Download className="mr-2 h-3.5 w-3.5" /> Export…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setPackaging(true)}>
            <Package className="mr-2 h-3.5 w-3.5" /> Export package…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setConfirmDelete(true)}>
            <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <DefinitionDialog definition={definition} open={viewing} onOpenChange={setViewing} />
      <PackageDialog definition={definition} open={packaging} onOpenChange={setPackaging} />

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &ldquo;{definition.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the pipeline, its published versions and its run history. Datasets, models and other results its runs produced stay in the project.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()}>Delete pipeline</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

interface CleanUpHistoryProps {
  projectId: string;
  onChanged: () => void;
}

export const HISTORY_KEEP_PER_PIPELINE = 10;

/** "Clean up history": keeps each pipeline's newest runs and removes the rest, after confirming. */
export function CleanUpHistoryButton({ projectId, onChanged }: CleanUpHistoryProps) {
  const [open, setOpen] = useState(false);

  const cleanUp = async () => {
    const { pruneRunHistory } = await import("@/lib/pipelines/runs/store");
    const removed = await pruneRunHistory(projectId, { keepPerPipeline: HISTORY_KEEP_PER_PIPELINE });
    toast.success(removed === 0 ? `Nothing to remove — every pipeline has ${HISTORY_KEEP_PER_PIPELINE} runs or fewer.` : `Removed ${removed} old run${removed === 1 ? "" : "s"}.`);
    onChanged();
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="rounded-lg border border-border px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground">
        Clean up history
      </button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clean up run history?</AlertDialogTitle>
            <AlertDialogDescription>
              Keeps the {HISTORY_KEEP_PER_PIPELINE} newest runs of every pipeline and removes older ones, including their step details. Runs in progress are never removed, and the datasets, models and
              other results the removed runs produced stay in the project.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void cleanUp()}>Clean up</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
