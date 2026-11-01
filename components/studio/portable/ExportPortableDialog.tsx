"use client";

// "Export portable project": writes the open model, its dataset and a Python runner into the project's folder (or a zip), so the design can be trained
// outside the browser. The work is in lib/portable (export.ts builds the files, write.ts and zip.ts put them somewhere); this is the dialog around it:
// what stops the export, where it goes, which edited files to keep, and the commands to run afterwards.

import { useMemo, useState } from "react";
import { AlertTriangle, Check, Download, FolderOpen, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { resolveMediaRef } from "@/lib/dataHub/mediaStore";
import { buildPortableProject, type BuiltProject, type ExportDesign } from "@/lib/portable/export";
import { fromBuilderGraph, portabilityOf, type PortabilityDiagnostic } from "@/lib/portable/ir/fromBuilderGraph";
import { PortableWriteError, planWrite, readProjectIndex, writePortableProject, type FileDecision, type PlannedFile, type WriteReport } from "@/lib/portable/write";
import { writeProjectZip, type ZipPlan } from "@/lib/portable/zip";
import { accessProjectFolder, NO_FOLDER_SUPPORT } from "@/lib/pipelines/portability/projectFolder";
import { getActiveProject } from "@/lib/project-store";
import type { SharedDataset } from "@/components/studio/builder/types";
import { cn } from "@/lib/utils";
import { formatBytes, plural } from "../datahub/ui/format";
import { HubButton, Segmented } from "../datahub/ui/hub";
import { CopyButton } from "../research/kit";

interface ExportPortableDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The model on the canvas, as it is now. Null, with `designNote` saying why, when there is nothing to export. */
  design: ExportDesign | null;
  designNote?: string | null;
  /** The dataset the Model Builder trains on, when its rows are all in memory. */
  dataset: SharedDataset | null;
  /** Why there is no `dataset`, when the active one cannot be exported. */
  datasetNote?: string | null;
}

type Check =
  | { kind: "stop"; title: string; message: string }
  | { kind: "not-portable"; blockers: PortabilityDiagnostic[] }
  | { kind: "data"; diagnostics: PortabilityDiagnostic[] }
  | { kind: "ready"; designName: string; datasetName: string; rows: number; notes: PortabilityDiagnostic[] };

type Phase =
  | { kind: "idle" }
  | { kind: "working"; label: string }
  | { kind: "decide"; built: BuiltProject; previous: Awaited<ReturnType<typeof readProjectIndex>>; conflicts: PlannedFile[]; root: FileSystemDirectoryHandle }
  | { kind: "done"; built: BuiltProject; report: WriteReport | null; zip: (ZipPlan & { bytes: number }) | null }
  | { kind: "error"; message: string };

const NO_HASH = `sha256:${"0".repeat(64)}`;

function preflight(design: ExportDesign | null, designNote: string | null | undefined, dataset: SharedDataset | null, datasetNote: string | null | undefined): Check {
  if (!getActiveProject()) return { kind: "stop", title: "Nothing to export", message: "No project is open." };
  if (!design) return { kind: "stop", title: "Nothing to export", message: designNote ?? "Draw a model in the Model Builder first." };
  const portability = portabilityOf(design.graph);
  if (!portability.portable) return { kind: "not-portable", blockers: portability.blockers };
  if (!dataset) return { kind: "stop", title: "No dataset to train on", message: datasetNote ?? "Choose a dataset in the Model Builder: the exported project carries the data the model trains on." };
  const compiled = fromBuilderGraph({ graph: design.graph, designId: design.id, graphHash: NO_HASH, dataset, training: design.training });
  if (!compiled.ok) return { kind: "data", diagnostics: compiled.diagnostics.filter((d) => d.severity === "blocker") };
  return { kind: "ready", designName: design.name, datasetName: dataset.name, rows: dataset.records.length, notes: compiled.notes };
}

export function ExportPortableDialog({ open, onOpenChange, design, designNote, dataset, datasetNote }: ExportPortableDialogProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [decisions, setDecisions] = useState<Record<string, FileDecision>>({});
  const [createRun, setCreateRun] = useState(true);
  const check = useMemo(() => (open ? preflight(design, designNote, dataset, datasetNote) : null), [open, design, designNote, dataset, datasetNote]);
  const canWriteFolder = typeof window !== "undefined" && typeof (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";

  const close = (next: boolean) => {
    if (!next) {
      setPhase({ kind: "idle" });
      setDecisions({});
    }
    onOpenChange(next);
  };

  /** Builds the files for the open design. Reads the images of an image dataset as it goes. */
  const build = async (previous: BuiltProject["project"] | null): Promise<BuiltProject> => {
    const project = getActiveProject();
    if (!project || !design || !dataset) throw new Error("The model or its dataset changed while the export was starting. Try again.");
    const result = await buildPortableProject({
      projectId: project.id,
      projectName: project.name,
      design,
      dataset,
      previous,
      createRun,
      readImage: async (ref) => {
        const blob = await resolveMediaRef(ref);
        if (!blob) throw new Error(`The image ${ref} is not in this browser's storage any more. Re-import the dataset.`);
        return new Uint8Array(await blob.arrayBuffer());
      },
      onProgress: (done, total) => setPhase({ kind: "working", label: `Reading images ${done.toLocaleString()} of ${total.toLocaleString()}` }),
    });
    if (!result.ok) throw new Error(result.diagnostics.map((d) => d.message).join(" "));
    return result;
  };

  const fail = (error: unknown) => setPhase({ kind: "error", message: error instanceof PortableWriteError || error instanceof Error ? error.message : String(error) });

  // Called from the button's click: the browser only asks for folder permission inside one.
  const toFolder = async () => {
    try {
      setPhase({ kind: "working", label: "Opening the project folder" });
      const project = getActiveProject();
      if (!project) throw new Error("No project is open.");
      const access = await accessProjectFolder(project.id, { prompt: true });
      if (!access.ok) throw new Error(access.reason);
      const previous = await readProjectIndex(access.root);
      setPhase({ kind: "working", label: "Building the project" });
      const built = await build(previous);
      const plan = await planWrite(access.root, built, previous);
      if (plan.conflicts.length > 0) {
        setDecisions(Object.fromEntries(plan.conflicts.map((c) => [c.path, "keep" as FileDecision])));
        setPhase({ kind: "decide", built, previous, conflicts: plan.conflicts, root: access.root });
        return;
      }
      await writeIt(access.root, built, previous, {});
    } catch (error) {
      fail(error);
    }
  };

  const writeIt = async (root: FileSystemDirectoryHandle, built: BuiltProject, previous: Awaited<ReturnType<typeof readProjectIndex>>, chosen: Record<string, FileDecision>) => {
    try {
      const report = await writePortableProject(root, built, previous, chosen, (done, total, path) => setPhase({ kind: "working", label: `Writing ${done + 1} of ${total}: ${path}` }));
      setPhase({ kind: "done", built, report, zip: null });
    } catch (error) {
      fail(error);
    }
  };

  const toZip = async () => {
    try {
      setPhase({ kind: "working", label: "Building the project" });
      const built = await build(null);
      const chunks: BlobPart[] = [];
      const zip = await writeProjectZip(built, async (chunk) => void chunks.push(chunk.slice()), (done, total) => setPhase({ kind: "working", label: `Packing ${done} of ${total}` }));
      const url = URL.createObjectURL(new Blob(chunks, { type: "application/zip" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${built.designSlug}.dlway-project.zip`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      setPhase({ kind: "done", built, report: null, zip });
    } catch (error) {
      fail(error);
    }
  };

  const working = phase.kind === "working";
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-[560px] gap-0 overflow-hidden rounded-[14px] border-border bg-background p-0 sm:rounded-[14px]">
        <div className="border-b border-border/70 px-5 pb-3.5 pt-4 pr-12">
          <DialogTitle className="font-display text-[15px] font-semibold tracking-tight">Export portable project</DialogTitle>
          <DialogDescription className="mt-1 text-[12.5px] leading-snug text-muted-foreground">
            Writes the open model, its dataset and a Python runner, so the model can also be trained with PyTorch outside the browser, on a GPU.
          </DialogDescription>
        </div>
        <div className="max-h-[60vh] space-y-3 overflow-y-auto px-5 py-4 text-[12.5px] leading-snug">
          {check?.kind === "stop" && (
            <Notice title={check.title}>{check.message}</Notice>
          )}
          {check?.kind === "not-portable" && (
            <Notice title="This model cannot be exported yet" tone="warn">
              <p className="mb-1.5">{plural(check.blockers.length, "thing")} keep{check.blockers.length === 1 ? "s" : ""} it browser-only:</p>
              <ul className="space-y-1.5">{check.blockers.map((b) => <li key={b.id}>• {b.message}</li>)}</ul>
            </Notice>
          )}
          {check?.kind === "data" && (
            <Notice title="The model and the dataset do not fit together yet" tone="warn">
              <ul className="space-y-1.5">{check.diagnostics.map((d) => <li key={d.id}>• {d.message}</li>)}</ul>
            </Notice>
          )}
          {check?.kind === "ready" && phase.kind === "idle" && (
            <>
              <p>
                <span className="font-semibold">{check.designName}</span> on <span className="font-semibold">{check.datasetName}</span> ({plural(check.rows, "row")}) can be exported. It writes <code className="font-mono text-[11.5px]">dlway.json</code> and a{" "}
                <code className="font-mono text-[11.5px]">dlway/</code> folder: the model as <code className="font-mono text-[11.5px]">ir.json</code> and PyTorch code, the data as Parquet, the runner, and a run waiting to be started.
              </p>
              {check.notes.length > 0 && (
                <details className="rounded-lg border border-border/70 px-3 py-2">
                  <summary className="cursor-pointer text-muted-foreground">{plural(check.notes.length, "note")} on how the browser differs from the canvas</summary>
                  <ul className="mt-2 space-y-1.5 text-muted-foreground">{check.notes.map((n) => <li key={n.id}>• {n.message}</li>)}</ul>
                </details>
              )}
              <label className="flex items-center gap-2 text-muted-foreground">
                <input type="checkbox" checked={createRun} onChange={(event) => setCreateRun(event.target.checked)} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" />
                Also prepare a run (a <code className="font-mono text-[11.5px]">config.json</code> for the runner to start from)
              </label>
            </>
          )}
          {working && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" /> {phase.label}…
            </p>
          )}
          {phase.kind === "decide" && (
            <>
              <Notice title="Some files were changed since they were written" tone="warn">
                Choose what to do with each. Nothing is overwritten unless you choose Replace.
              </Notice>
              <ul className="space-y-2">
                {phase.conflicts.map((file) => (
                  <li key={file.path} className="rounded-lg border border-border/70 px-3 py-2">
                    <p className="truncate font-mono text-[11.5px]" title={file.path}>{file.path}</p>
                    <p className="mb-1.5 text-muted-foreground">{file.status === "edited" ? "Edited since it was written." : "Already in the folder, and not written by DLWAY."}</p>
                    <Segmented<FileDecision>
                      size="sm"
                      value={decisions[file.path] ?? "keep"}
                      onChange={(value) => setDecisions((current) => ({ ...current, [file.path]: value }))}
                      options={[
                        { value: "keep", label: "Keep mine" },
                        { value: "replace", label: "Replace" },
                        { value: "keep-both", label: "Keep both" },
                      ]}
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
          {phase.kind === "done" && <Done phase={phase} />}
          {phase.kind === "error" && (
            <Notice title="The export did not finish" tone="warn">
              {phase.message}
            </Notice>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-border/70 px-5 py-3">
          {phase.kind === "decide" ? (
            <>
              <HubButton variant="ghost" onClick={() => setPhase({ kind: "idle" })}>Back</HubButton>
              <HubButton variant="gradient" onClick={() => void writeIt(phase.root, phase.built, phase.previous, decisions)}>Write the project</HubButton>
            </>
          ) : phase.kind === "done" ? (
            <HubButton variant="gradient" onClick={() => close(false)}>Done</HubButton>
          ) : (
            <>
              <HubButton variant="ghost" onClick={() => close(false)}>{check?.kind === "ready" ? "Cancel" : "Close"}</HubButton>
              {check?.kind === "ready" && (
                <>
                  <HubButton variant="outline" disabled={working} onClick={() => void toZip()} title="A .dlway-project.zip to save, for a browser that cannot write to a folder">
                    <Download aria-hidden className="mr-1.5 h-3.5 w-3.5" /> Download a zip
                  </HubButton>
                  <HubButton variant="gradient" disabled={working || !canWriteFolder} onClick={() => void toFolder()} title={canWriteFolder ? "Write into the project's folder on disk" : NO_FOLDER_SUPPORT}>
                    <FolderOpen aria-hidden className="mr-1.5 h-3.5 w-3.5" /> Write to the project folder
                  </HubButton>
                </>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Notice({ title, tone, children }: { title: string; tone?: "warn"; children: React.ReactNode }) {
  return (
    <div className={cn("rounded-lg border px-3 py-2.5", tone === "warn" ? "border-hub-warn/40 bg-hub-warn/[0.06]" : "border-border/70 bg-foreground/[0.03]")}>
      <p className="mb-1 flex items-center gap-1.5 font-semibold">
        {tone === "warn" && <AlertTriangle aria-hidden className="h-3.5 w-3.5 text-hub-warn" />}
        {title}
      </p>
      <div className="text-foreground/85">{children}</div>
    </div>
  );
}

function Done({ phase }: { phase: Extract<Phase, { kind: "done" }> }) {
  const { built, report, zip } = phase;
  const commands = built.commands.join("\n");
  return (
    <>
      <p className="flex items-center gap-1.5 font-semibold">
        <Check aria-hidden className="h-4 w-4 text-hub-success" strokeWidth={2.5} />
        {report ? `Wrote ${plural(report.written.length, "file")} (${formatBytes(report.bytes)}) to the project folder.` : `Saved ${built.designSlug}.dlway-project.zip.`}
      </p>
      {report && report.unchanged.length > 0 && <p className="text-muted-foreground">{plural(report.unchanged.length, "file")} already up to date.</p>}
      {report && report.kept.length > 0 && <p className="text-muted-foreground">Kept your versions of {report.kept.join(", ")}.</p>}
      {report && report.keptBoth.length > 0 && <p className="text-muted-foreground">New versions written beside {report.keptBoth.map(([, copy]) => copy).join(", ")}.</p>}
      {zip && zip.excluded.length > 0 && (
        <Notice title="Some data was left out of the zip" tone="warn">
          {zip.excluded.map((e) => <p key={e.path}>{e.path}: {e.reason}. The project records it as stored outside, so the runner will say it is missing instead of failing.</p>)}
        </Notice>
      )}
      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-muted-foreground">To train it with PyTorch, from the project folder:</span>
          <CopyButton text={commands} label="Copy" />
        </div>
        <pre className="overflow-x-auto rounded-lg border border-border/70 bg-foreground/[0.04] p-2.5 font-mono text-[11px] leading-relaxed">{commands}</pre>
      </div>
    </>
  );
}
