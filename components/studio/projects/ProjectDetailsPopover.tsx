"use client";

import { useEffect, useId, useState, type ReactElement, type ReactNode } from "react";
import { Check, ChevronDown, Copy, FolderOpen, HardDrive, Loader2, Monitor, X } from "lucide-react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { subscribeWorkspace } from "@/lib/workspace-store";
import { readProjectDetails, viewProjectFolderLocation, type ProjectDetails } from "@/lib/studio/projectDetails";
import { formatBytes, plural } from "../datahub/ui/format";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 py-2 text-xs"><dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 break-words text-right text-foreground">{children}</dd></div>;
}

function date(value: number | null) {
  return value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Not available";
}

export function ProjectDetailsPopover({ projectId, children, onOpenProject }: { projectId: string; children: ReactElement; onOpenProject?: () => void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState<ProjectDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [copied, setCopied] = useState(false);
  const current = details?.id === projectId ? details : null;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      const request = ++generation;
      try {
        const next = await readProjectDetails(projectId);
        if (!cancelled && request === generation) { setDetails(next); setError(null); }
      } catch {
        if (!cancelled && request === generation) setError("Project details couldn’t be read. Close this panel and try again.");
      }
    };
    const schedule = () => { clearTimeout(timer); timer = setTimeout(() => void refresh(), 200); };
    void refresh();
    window.addEventListener("studio:projectsChanged", schedule);
    window.addEventListener("studio:projectChanged", schedule);
    const unsubscribe = subscribeWorkspace(schedule);
    return () => { cancelled = true; clearTimeout(timer); unsubscribe(); window.removeEventListener("studio:projectsChanged", schedule); window.removeEventListener("studio:projectChanged", schedule); };
  }, [open, projectId]);

  const locate = async () => {
    if (!current?.folder) return;
    setLocating(true);
    try { await viewProjectFolderLocation(current.folder.handle); setError(null); }
    catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)); }
    finally { setLocating(false); }
  };

  const folder = current?.folder;
  const connection = current?.folderMissing ? "Folder unavailable" : folder?.editorConnected ? "Connected for saving" : folder?.permission === "granted" ? "Folder access allowed" : folder ? "Reconnect in Explorer to save" : "Browser storage";

  return <Popover open={open} onOpenChange={next => { setOpen(next); setCopied(false); }}>
    <PopoverTrigger asChild onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>{children}</PopoverTrigger>
    <PopoverContent align="start" sideOffset={10} aria-labelledby={`${id}-title`} className="w-[380px] max-h-[min(640px,85dvh)] overflow-y-auto rounded-xl p-0 data-[state=open]:duration-150 motion-reduce:animate-none" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
      <div className="flex items-start justify-between gap-3 px-5 pt-5">
        <div className="min-w-0"><h2 id={`${id}-title`} className="text-sm font-semibold">Project details</h2><p className="mt-1 break-words text-xs text-muted-foreground">{current?.name ?? "Loading project…"}</p></div>
        <PopoverPrimitive.Close asChild><Button variant="ghost" size="icon" className="-mr-2 -mt-2 h-8 w-8 shrink-0" aria-label="Close project details"><X className="h-3.5 w-3.5" /></Button></PopoverPrimitive.Close>
      </div>
      {!current && !error && <div role="status" className="flex items-center gap-2 px-5 py-8 text-xs text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Reading project details…</div>}
      {current && <>
        <div className="mx-5 mb-3 mt-5 flex gap-3 rounded-lg bg-muted/60 p-3.5">
          {folder ? <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> : <Monitor className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium">{folder ? "Folder on this computer" : "Saved in this browser"}</p>
            {folder && <p className="mt-1 break-all font-mono text-xs text-foreground">{folder.name}/</p>}
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{connection}</p>
            {folder ? <>
              <Button variant="link" size="sm" disabled={locating || current.folderMissing} onClick={() => void locate()} className="-ml-2 mt-1 h-8 gap-1.5 px-2 text-xs"><FolderOpen className="h-3.5 w-3.5" />{locating ? "Opening folder picker…" : "View folder location"}</Button>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">The browser hides the full system path. Opens a folder picker at this location when available, without changing your project.</p>
            </> : <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">Kept in this browser’s storage, without a linked project folder. Use “Keep in a folder” in Explorer to save project files to disk.</p>}
            {current.folderMissing && <p className="mt-2 text-xs leading-relaxed text-destructive">The saved folder could not be found. The browser copy is still available; reopen the folder in Explorer to reconnect it.</p>}
          </div>
        </div>
        <dl className="divide-y divide-border/60 px-5">
          <Row label="Created">{date(current.createdAt)}</Row>
          <Row label="Updated in Studio">{date(current.updatedAt)}</Row>
          <Row label="Project contents"><span className="block">{plural(current.files, "file")}</span><span className="mt-1 block text-muted-foreground">{plural(current.datasets, "dataset")} · {plural(current.models, "model")}</span></Row>
          {current.unsavedFiles !== null && <Row label="Editor changes">{current.unsavedFiles ? `${plural(current.unsavedFiles, "file")} unsaved` : "No pending changes"}</Row>}
          {folder?.manifestModifiedAt && <Row label="Metadata on disk">{date(folder.manifestModifiedAt)}</Row>}
        </dl>
        <details className="mx-5 mb-4 mt-3 border-t border-border/60 pt-3">
          <summary className="flex cursor-pointer list-none items-center justify-between rounded py-1 text-xs text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">Technical details<ChevronDown className="h-3.5 w-3.5" /></summary>
          <dl className="mt-2 divide-y divide-border/60">
            <Row label="Project ID"><span className="inline-flex max-w-full items-start gap-1"><code className="min-w-0 select-all break-all text-[11px]">{current.id}</code><button type="button" className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring" aria-label={copied ? "Project ID copied" : "Copy project ID"} onClick={() => { if (!navigator.clipboard) { setError("Copy is unavailable. Select the project ID to copy it."); return; } void navigator.clipboard.writeText(current.id).then(() => setCopied(true), () => setError("Couldn’t copy the project ID. Select the text to copy it.")); }}>{copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}</button></span></Row>
            <Row label="Schema version">{current.schemaVersion ?? "Not available"}</Row>
            <Row label="Editor text">{formatBytes(current.editorTextBytes)}<span className="mt-0.5 block text-[11px] text-muted-foreground">Loaded text only; excludes datasets and binary files.</span></Row>
            {folder && <Row label="Metadata file"><code className="text-[11px]">.dlway/project.json</code><span className="mt-0.5 block text-muted-foreground">{folder.manifest === "present" ? "Found on disk" : folder.manifest === "missing" ? "Not written to this folder yet" : "Not verified"}</span></Row>}
          </dl>
        </details>
        {onOpenProject && <div className="border-t border-border/60 px-5 py-3"><Button variant="outline" size="sm" className="w-full gap-2 text-xs" onClick={() => { setOpen(false); onOpenProject(); }}><FolderOpen className="h-3.5 w-3.5" />Open in Explorer</Button></div>}
      </>}
      {error && <p role="alert" className="px-5 py-4 text-xs leading-relaxed text-destructive">{error}</p>}
    </PopoverContent>
  </Popover>;
}
