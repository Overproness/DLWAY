"use client";

// What the editor area shows when it has no file to show: nothing open in the project, or no
// project open in the editor at all.

import { useState } from "react";
import { ChevronRight, FilePlus2, FileUp, FolderOpen, Search } from "lucide-react";
import { loadSavedProjects, type SavedSession } from "@/lib/project-store";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "../datahub/ui/format";
import { HubButton, Kbd, hubInputClass } from "../datahub/ui/hub";
import { MOD_KEY, MicroLabel } from "../builder/ui";
import { TEMPLATES, type TemplateKey } from "./templates";
import { ExplorerMark } from "./ui";

/** A project is open but no file is: the way to one. */
export function NothingOpen({ fileCount, onNewFile, onSearch }: { fileCount: number; onNewFile: () => void; onSearch: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <ExplorerMark size={36} />
      <p className="mt-1 font-display text-[16px] font-semibold tracking-tight text-foreground">Nothing open</p>
      <p className="max-w-[46ch] text-[12.5px] leading-relaxed text-muted-foreground">
        {fileCount > 0 ? "Pick a file in Files to edit it here, or start a new one." : "This project has no files yet. Start one, and Run executes it in this browser."}
      </p>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
        <HubButton variant="outline" onClick={onNewFile}>
          <FilePlus2 aria-hidden className="h-3.5 w-3.5" /> New file
        </HubButton>
        {fileCount > 0 && (
          <HubButton variant="outline" onClick={onSearch}>
            <Search aria-hidden className="h-3.5 w-3.5" /> Search in files
          </HubButton>
        )}
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
        <Kbd>F1</Kbd> opens the command palette · <Kbd>{MOD_KEY} ⇧ F</Kbd> searches
      </p>
    </div>
  );
}

const TEMPLATE_NOTES: Partial<Record<TemplateKey, string>> = {
  tensorflow: "A model that trains in this browser, on the GPU when there is one",
  python: "NumPy, pandas and matplotlib, run in the browser",
  react: "A React and TypeScript app to read and edit",
  node: "A small command-line script",
  empty: "Two files to start from",
};

/** No project is open in the editor: open one, or start one. Shown rarely — the Projects view is
 *  where projects are usually opened — but the editor can hold no project for a moment. */
export function OpenProject({
  onOpenFolder,
  onOpenFiles,
  onTemplate,
  onOpenProject,
  onOpenProjectsView,
}: {
  onOpenFolder: () => void;
  onOpenFiles: () => void;
  onTemplate: (key: TemplateKey, projectName: string) => void;
  onOpenProject: (projectId: string) => void;
  onOpenProjectsView?: () => void;
}) {
  // The Explorer only renders in the browser, where the saved list is in local storage.
  const [projects] = useState<SavedSession[]>(() => loadSavedProjects());
  const [name, setName] = useState("my-project");

  return (
    <div className="hub-spotlight flex h-full min-h-0 flex-1 overflow-y-auto">
      <div className="m-auto w-full max-w-[600px] px-6 py-10">
        <div className="flex items-center gap-3">
          <ExplorerMark size={34} />
          <div>
            <h2 className="font-display text-[20px] font-semibold tracking-tight text-foreground">Open a project</h2>
            <p className="text-[12.5px] text-muted-foreground">The Explorer edits and runs a project&apos;s files. Open one you have, or start from a template.</p>
          </div>
        </div>

        {projects.length > 0 && (
          <section aria-label="Saved projects" className="mt-7">
            <div className="mb-2 flex items-center justify-between">
              <MicroLabel>Saved projects</MicroLabel>
              {onOpenProjectsView && (
                <button type="button" onClick={onOpenProjectsView} className="text-[11.5px] font-medium text-primary hover:underline">
                  Manage all projects →
                </button>
              )}
            </div>
            <ul className="overflow-hidden rounded-[11px] border border-border bg-card/60">
              {projects.slice(0, 6).map((project) => (
                <li key={project.id} className="border-b border-border/60 last:border-0">
                  <button type="button" onClick={() => project.id && onOpenProject(project.id)} className="group flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-foreground/[0.04]">
                    <FolderOpen aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-foreground">{project.projectName}</span>
                      <span className="block font-mono text-[10.5px] text-muted-foreground">
                        {Object.keys(project.fileContents ?? {}).length} files{project.updatedAt ? ` · ${formatRelativeTime(project.updatedAt)}` : ""}
                      </span>
                    </span>
                    <ChevronRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50 transition-colors group-hover:text-primary" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-label="From this computer" className="mt-6 grid grid-cols-2 gap-2.5">
          <button type="button" onClick={onOpenFolder} className="flex items-center gap-3 rounded-[11px] border border-border bg-card/60 px-4 py-3 text-left transition-colors hover:border-primary/45 hover:bg-primary/[0.04]">
            <FolderOpen aria-hidden className="h-5 w-5 shrink-0 text-primary" />
            <span>
              <span className="block text-[12.5px] font-semibold text-foreground">Open a folder…</span>
              <span className="block text-[11.5px] text-muted-foreground">Edits save back to it</span>
            </span>
          </button>
          <button type="button" onClick={onOpenFiles} className="flex items-center gap-3 rounded-[11px] border border-border bg-card/60 px-4 py-3 text-left transition-colors hover:border-primary/45 hover:bg-primary/[0.04]">
            <FileUp aria-hidden className="h-5 w-5 shrink-0 text-primary" />
            <span>
              <span className="block text-[12.5px] font-semibold text-foreground">Open files…</span>
              <span className="block text-[11.5px] text-muted-foreground">Copies kept in this browser</span>
            </span>
          </button>
        </section>

        <section aria-label="Templates" className="mt-7">
          <label className="block">
            <MicroLabel>New project name</MicroLabel>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="my-project" className={cn(hubInputClass, "mt-1.5 h-9")} />
          </label>
          <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(Object.entries(TEMPLATES) as [TemplateKey, (typeof TEMPLATES)[TemplateKey]][]).map(([key, template]) => (
              <li key={key}>
                <button
                  type="button"
                  onClick={() => onTemplate(key, name.trim() || template.name)}
                  className={cn(
                    "flex h-full w-full items-start gap-3 rounded-[11px] border px-3.5 py-3 text-left transition-colors",
                    key === "tensorflow" ? "border-primary/45 bg-primary/[0.06] hover:bg-primary/[0.1]" : "border-border bg-card/60 hover:border-primary/40 hover:bg-primary/[0.04]",
                  )}
                >
                  {typeof template.icon === "string" ? (
                    <span className="grid h-5 w-5 shrink-0 place-items-center font-mono text-[10px] font-semibold text-primary">{template.icon}</span>
                  ) : (
                    <template.icon aria-hidden className="h-5 w-5 shrink-0 text-primary" />
                  )}
                  <span className="min-w-0">
                    <span className="block text-[12.5px] font-semibold text-foreground">{template.name}</span>
                    <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">{TEMPLATE_NOTES[key]}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
