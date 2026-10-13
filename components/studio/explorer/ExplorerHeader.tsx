"use client";

// The Explorer's header. Left, the project and where it is kept; right, what a run of the open
// file is given — the dataset as hubData, the runtime it runs on — and Run itself. The dataset
// pill is the Model Builder's: the two modules read the same Data Hub the same way.

import type { ReactNode } from "react";
import { Check, ChevronDown, CloudCog, FileUp, FolderInput, FolderOpen, FolderKanban, HardDrive, Link2, Play, Save, Settings2, Square, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { GPUKind } from "@/hooks/use-gpu-adapter";
import type { TFJSStatus } from "@/hooks/use-tfjs";
import type { PyodideStatus } from "@/hooks/use-pyodide";
import { cn } from "@/lib/utils";
import { BROWSER_ONLY_EXPLANATION, NO_FOLDER_SUPPORT_EXPLANATION, canSaveToFolder } from "@/lib/studio/folderSupport";
import { Dot, HubButton, Tag, type HubTone } from "../datahub/ui/hub";
import { MOD_KEY } from "../builder/ui";
import type { RunnerKind } from "./files";
import type { StorageState } from "./FilesPanel";
import { AppearanceMenu } from "./AppearancePicker";
import { ExplorerMark } from "./ui";

const PILL = "flex h-8 min-w-0 shrink items-center gap-2 rounded-[9px] border border-border bg-foreground/[0.03] px-2.5 text-left transition-colors hover:bg-foreground/[0.07]";

type RuntimeStatus = TFJSStatus | PyodideStatus;

function statusTone(status: RuntimeStatus): HubTone {
  if (status === "ready") return "success";
  if (status === "running") return "accent";
  if (status === "error") return "danger";
  return "warn";
}

function statusWord(status: RuntimeStatus): string {
  if (status === "loading") return "starting";
  return status;
}

export interface RuntimeInfo {
  runner: RunnerKind;
  tfjs: { status: TFJSStatus; backend: string | null; gpuKind: GPUKind; gpuName: string | null };
  python: { status: PyodideStatus; remote: boolean; label: string };
}

/** What the runtime pill says for the open file: its name, and the state of the runtime behind it. */
export function runtimeSummary(info: RuntimeInfo): { label: string; status: RuntimeStatus | null; detail: string } {
  const { runner, tfjs, python } = info;
  if (runner === "tfjs") return { label: tfjs.backend ? `TF.js · ${tfjs.backend}` : "TF.js", status: tfjs.status, detail: "TensorFlow.js in a worker" };
  if (runner === "js") return { label: "JS sandbox", status: "ready", detail: "JavaScript in a sandboxed worker" };
  if (runner === "python" || runner === "notebook") return { label: python.remote ? "Jupyter" : "Pyodide", status: python.status, detail: python.remote ? `Python on ${python.label}` : "Python in this browser (WebAssembly)" };
  return { label: "No runner", status: null, detail: "Run takes .js, .ts, .py and .ipynb files" };
}

function RuntimeMenu({ info, onConnectKernel, onOpenComputeSettings }: { info: RuntimeInfo; onConnectKernel: () => void; onOpenComputeSettings: () => void }) {
  const summary = runtimeSummary(info);
  const { tfjs, python } = info;
  const gpu =
    tfjs.gpuKind === "dedicated"
      ? { tone: "success" as const, text: "dedicated GPU" }
      : tfjs.gpuKind === "integrated"
        ? { tone: "warn" as const, text: "integrated GPU, training is slower" }
        : tfjs.gpuKind === "software"
          ? { tone: "danger" as const, text: "no hardware GPU, runs on the CPU" }
          : null;
  const row = (active: boolean, title: string, detail: ReactNode, status: RuntimeStatus) => (
    <div className="flex items-start gap-2.5 px-2 py-1.5">
      <Check aria-hidden className={cn("mt-0.5 h-3.5 w-3.5 shrink-0 text-primary", !active && "invisible")} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-[12.5px] font-medium text-foreground">
          {title}
          <span className="flex items-center gap-1 font-mono text-[10.5px] font-normal text-muted-foreground">
            <Dot tone={statusTone(status)} size={5} /> {statusWord(status)}
          </span>
        </span>
        <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">{detail}</span>
      </span>
    </div>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Runtime for the open file: ${summary.label}${summary.status ? `, ${statusWord(summary.status)}` : ""}`} title={summary.detail} className={cn(PILL, "shrink-0")}>
          {summary.status ? <Dot tone={statusTone(summary.status)} className={cn(summary.status === "loading" && "animate-pulse")} /> : <Dot ring />}
          <span className="font-mono text-[11.5px] text-foreground/90">{summary.label}</span>
          <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[320px]">
        <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Run uses, by the kind of file</DropdownMenuLabel>
        {row(
          info.runner === "tfjs",
          "TensorFlow.js",
          <>
            .js and .ts that use TF.js{tfjs.backend ? ` · ${tfjs.backend}` : ""}
            {gpu && (
              <span className={cn("mt-0.5 flex items-center gap-1.5", gpu.tone === "success" ? "text-hub-success" : gpu.tone === "warn" ? "text-hub-warn" : "text-hub-danger")}>
                <Dot tone={gpu.tone} size={5} /> {tfjs.gpuName ? `${tfjs.gpuName} · ` : ""}
                {gpu.text}
              </span>
            )}
          </>,
          tfjs.status,
        )}
        {row(info.runner === "js", "JavaScript sandbox", "Other .js and .ts, a worker with no TF.js", "ready")}
        {row(info.runner === "python" || info.runner === "notebook", python.remote ? `Python · ${python.label}` : "Python · Pyodide", python.remote ? "The attached Jupyter kernel runs .py and .ipynb" : ".py and .ipynb, in this browser", python.status)}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onConnectKernel} className="gap-2 text-[12.5px]">
          <CloudCog aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
          {python.remote ? "Manage the Jupyter connection…" : "Run Python on a Jupyter kernel…"}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onOpenComputeSettings} className="gap-2 text-[12.5px]">
          <Settings2 aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
          Compute settings
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function storageTag(storage: StorageState): { tone: HubTone; label: string; title: string } {
  if (storage.kind === "disk") return { tone: "success", label: "on disk", title: `Saved to the folder “${storage.folder}” on this computer` };
  if (storage.kind === "reconnect") return { tone: "warn", label: "folder not connected", title: `“${storage.folder}” needs your permission again before saves reach it` };
  return { tone: "neutral", label: "in this browser", title: "Kept in this browser’s storage only" };
}

interface ExplorerHeaderProps {
  projectName: string;
  storage: StorageState;
  unsaved: number;
  datasetControl: ReactNode;
  runtime: RuntimeInfo;
  running: boolean;
  /** Why Run cannot start now; null when it can. */
  runBlocked: string | null;
  runTitle: string;
  onRun: () => void;
  onStop: () => void;
  onKeepInFolder: () => void;
  onReconnect: () => void;
  onOpenFolder: () => void;
  onOpenFiles: () => void;
  onSaveAll: () => void;
  onOpenProjects: () => void;
  onCloseProject: () => void;
  onConnectKernel: () => void;
  onOpenComputeSettings: () => void;
}

export function ExplorerHeader(props: ExplorerHeaderProps) {
  const { projectName, storage, unsaved } = props;
  const tag = storageTag(storage);
  return (
    <header className="@container flex h-[50px] shrink-0 items-center gap-2 border-b border-border/70 px-4">
      <ExplorerMark />
      <h1 className="shrink-0 font-display text-[14px] font-semibold tracking-tight text-foreground">Explorer</h1>
      <span aria-hidden className="text-muted-foreground/50">
        /
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`Project: ${projectName}`} className="flex min-w-0 max-w-[280px] items-center gap-1.5 rounded-lg px-1.5 py-1 text-[13px] font-semibold text-foreground transition-colors hover:bg-foreground/[0.05]">
            <span className="truncate">{projectName}</span>
            <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[300px]">
          <div className="flex items-start gap-2.5 px-2 py-2">
            <HardDrive aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 text-[12px] leading-snug">
              <span className="flex items-center gap-1.5 font-medium text-foreground">
                <Dot tone={tag.tone} /> {storage.kind === "disk" ? `On disk · ${storage.folder}` : storage.kind === "reconnect" ? `${storage.folder} · not connected` : "In this browser"}
              </span>
              <span className="mt-0.5 block text-[11.5px] text-muted-foreground">
                {storage.kind === "disk"
                  ? "Saving writes each file to the folder. Trained models go to its models/ folder."
                  : storage.kind === "reconnect"
                    ? "The project came from a folder. Reconnect to let saves reach it again; until then they stay in this browser."
                    : canSaveToFolder()
                      ? `${BROWSER_ONLY_EXPLANATION} Keep it in a folder to have the files on your computer, with trained models beside them.`
                      : `${BROWSER_ONLY_EXPLANATION} ${NO_FOLDER_SUPPORT_EXPLANATION}`}
              </span>
            </span>
          </div>
          {storage.kind === "browser" && canSaveToFolder() && (
            <DropdownMenuItem onSelect={props.onKeepInFolder} className="gap-2 text-[12.5px]">
              <FolderInput aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
              Keep in a folder…
            </DropdownMenuItem>
          )}
          {storage.kind === "reconnect" && (
            <DropdownMenuItem onSelect={props.onReconnect} className="gap-2 text-[12.5px]">
              <Link2 aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
              Reconnect to {storage.folder}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={props.onSaveAll} disabled={unsaved === 0} className="gap-2 text-[12.5px]">
            <Save aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
            Save all
            <span className="ml-auto font-mono text-[10.5px] text-muted-foreground">{unsaved > 0 ? `${unsaved} unsaved` : "all saved"}</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Open instead</DropdownMenuLabel>
          <DropdownMenuItem onSelect={props.onOpenFolder} className="gap-2 text-[12.5px]">
            <FolderOpen aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
            A folder from this computer…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={props.onOpenFiles} className="gap-2 text-[12.5px]">
            <FileUp aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
            Files from this computer…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={props.onOpenProjects} className="gap-2 text-[12.5px]">
            <FolderKanban aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
            Another project…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={props.onCloseProject} className="gap-2 text-[12.5px]">
            <X aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
            Close the project
            <span className="ml-auto font-mono text-[10.5px] text-muted-foreground">{MOD_KEY} ⇧ Q</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="hidden @2xl:inline-flex" title={tag.title}>
        <Tag tone={tag.tone}>{tag.label}</Tag>
      </span>
      {unsaved > 0 && <span className="hidden shrink-0 font-mono text-[10.5px] text-primary @3xl:inline">{unsaved} unsaved</span>}
      <span className="flex-1" />
      <AppearanceMenu className={cn(PILL, "w-8 shrink-0 justify-center px-0")} />
      {props.datasetControl}
      <RuntimeMenu info={props.runtime} onConnectKernel={props.onConnectKernel} onOpenComputeSettings={props.onOpenComputeSettings} />
      {props.running ? (
        <HubButton variant="danger" onClick={props.onStop} title="Stop the run (Ctrl+C in the terminal)">
          <Square aria-hidden className="h-2.5 w-2.5 fill-current" />
          Stop
        </HubButton>
      ) : (
        <HubButton variant="gradient" aria-label="Run" disabled={props.runBlocked !== null} onClick={props.onRun} title={props.runBlocked ?? props.runTitle}>
          <Play aria-hidden className="h-3 w-3 fill-current" />
          Run
        </HubButton>
      )}
    </header>
  );
}
