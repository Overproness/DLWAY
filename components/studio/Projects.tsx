import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { motion } from "framer-motion";
import {
  FolderKanban, Folder, FolderOpen, Info, Plus, Pencil, Trash2, Search,
  Database, Boxes, FileCode2, MonitorUp,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import {
  loadSavedProjects,
  getActiveProjectId,
  deleteProject,
  renameProject,
  formatTimeAgo,
  loadProject,
  type SavedSession,
  type StudioProject,
} from "@/lib/project-store";
import { TEMPLATES } from "@/components/studio/explorer/templates";
import { plural } from "@/components/studio/datahub/ui/format";
import { NO_FOLDER_SUPPORT_EXPLANATION, canSaveToFolder } from "@/lib/studio/folderSupport";
import { confirmLeaveProject } from "@/lib/pipelines/runtime/projectSwitchGuard";
import { requestProject } from "@/lib/studio/projectRequests";
import { requestRunner } from "@/lib/studio/runConsole";
import { Segmented } from "@/components/studio/datahub/ui/hub";
import { StorageView } from "@/components/studio/projects/StorageView";
import { ProjectDetailsPopover } from "@/components/studio/projects/ProjectDetailsPopover";
import { OPEN_VIEW_EVENT, consumeOpenViewRequest, peekOpenViewRequest } from "@/lib/studioNavigation";
import { desktopUrl, launchDesktop } from "@/lib/portable/desktop";

/** Whether the browser has a folder picker never changes while the page is open. */
const noChanges = () => () => {};

/** What a project card says about what is in the project: counts, and the datasets by name. The way items
 *  connect (lineage) is not here; it is in Data Hub, on the dataset it belongs to. */
function assetSummary(project: StudioProject | null) {
  const assets = Object.values(project?.assets ?? {}).filter((a) => a.status !== "archived");
  const datasets = assets.filter((a) => a.type === "dataSource" || a.type === "dataset" || a.type === "predictionDataset");
  const models = assets.filter((a) => a.type === "modelGraph" || a.type === "modelArtifact").length;
  const code = assets.filter((a) => a.type === "generatedCode").length;
  const datasetNames = [...new Set(datasets.map((a) => a.name))].sort((x, y) => x.localeCompare(y));
  return { data: datasets.length, models, code, total: assets.length, datasetNames };
}

export function ProjectsView({
  onNavigateToCode,
}: {
  onNavigateToCode: () => void;
}) {
  const [projects, setProjects] = useState<SavedSession[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SavedSession | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState("my-project");
  // Another view can ask for the Storage tab (Deployment's "Manage storage"); the request is read once here, and again when the view is already open.
  const [tab, setTab] = useState<"projects" | "storage">(() => (typeof window !== "undefined" && peekOpenViewRequest("projects")?.tab === "storage" ? "storage" : "projects"));
  useEffect(() => {
    consumeOpenViewRequest("projects");
    const onOpenView = () => {
      const request = consumeOpenViewRequest("projects");
      if (request?.tab === "storage" || request?.tab === "projects") setTab(request.tab);
    };
    window.addEventListener(OPEN_VIEW_EVENT, onOpenView);
    return () => window.removeEventListener(OPEN_VIEW_EVENT, onOpenView);
  }, []);

  const refresh = useCallback(() => {
    setProjects(loadSavedProjects());
    setActiveId(getActiveProjectId());
  }, []);

  // The Code editor is what creates and opens projects. Have it loaded before one is asked for, so
  // a new project's folder prompt opens on the very click that asked.
  useEffect(() => {
    requestRunner();
  }, []);

  useEffect(() => {
    // The projects live in localStorage, which the server render cannot read: they are loaded once mounted, then again on each change.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring client-only persisted state post-mount
    refresh();
    window.addEventListener("studio:projectsChanged", refresh);
    return () =>
      window.removeEventListener("studio:projectsChanged", refresh);
  }, [refresh]);

  const filtered = projects.filter((project) =>
    project.projectName.toLowerCase().includes(search.toLowerCase()),
  );

  // Per-project asset summaries, computed once per project-list change rather
  // than re-reading localStorage on every render.
  const summaries = useMemo(() => {
    const map = new Map<string, ReturnType<typeof assetSummary>>();
    for (const p of projects) {
      if (!p.id) continue;
      map.set(p.id, assetSummary(loadProject(p.id)));
    }
    return map;
  }, [projects]);

  /** Switching to another project stops a pipeline running in this one — ask first (not when it is the same project). */
  const mayLeaveForProject = async (id?: string) => {
    const open = getActiveProjectId();
    return !open || open === id || (await confirmLeaveProject(open));
  };

  const openProject = async (id: string) => {
    if (!(await mayLeaveForProject(id))) return;
    requestProject({ kind: "open", projectId: id });
    onNavigateToCode();
  };

  /** Asks DLWAY Desktop to open the project (by id: the Desktop finds the folder it was exported to, or asks for it once). Nothing here can tell whether the Desktop knew it. */
  const openInDesktop = async (projectId: string, name: string) => {
    const answer = await launchDesktop(desktopUrl({ projectId }));
    if (answer === "answered") {
      toast.info(`Asked DLWAY Desktop to open "${name}"`, {
        description: "If it does not know where the project is, it asks for the folder you exported it to, once. A project that was never exported has no folder yet: open it, press Scale to GPU in the Model Builder, then try again.",
      });
    } else {
      toast.warning("DLWAY Desktop did not open", {
        description: "Install DLWAY Desktop, or open the project, press Scale to GPU in the Model Builder and run the commands it shows in a terminal.",
      });
    }
  };

  const startRename = (project: SavedSession) => {
    setRenamingId(project.id || null);
    setRenameValue(project.projectName);
  };

  const commitRename = (id: string) => {
    const name = renameValue.trim();
    setRenamingId(null);
    if (!name) return;
    const updated = renameProject(id, name);
    if (updated) {
      window.dispatchEvent(
        new CustomEvent("studio:projectRenamed", {
          detail: { projectId: id, name },
        }),
      );
      toast.success(`Renamed to "${name}"`);
    }
  };

  const confirmDelete = async () => {
    const target = deleteTarget;
    if (!target?.id) return;
    setDeleteTarget(null);
    // Deleting the open project closes it, which stops a pipeline running in it.
    if (target.id === getActiveProjectId() && !(await confirmLeaveProject(target.id))) return;
    await deleteProject(target.id);
    window.dispatchEvent(
      new CustomEvent("studio:projectDeleted", {
        detail: { projectId: target.id },
      }),
    );
    toast.info(`Deleted "${target.projectName}"`);
  };

  // The way in for a project this browser has never seen: a folder from the Desktop or another computer.
  const hasFolderPicker = useSyncExternalStore(noChanges, canSaveToFolder, () => false);
  const openProjectFolder = async () => {
    let directory: FileSystemDirectoryHandle;
    try {
      // Asked first: the browser only shows its picker straight from the click.
      directory = await (window as unknown as { showDirectoryPicker: (options: { mode: "readwrite" }) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker({ mode: "readwrite" });
    } catch (error) {
      if ((error as { name?: string })?.name !== "AbortError") toast.error("Couldn't open a folder", { description: error instanceof Error ? error.message : String(error) });
      return;
    }
    requestProject({ kind: "folder", directory });
    onNavigateToCode();
  };

  const createFromTemplate = async (key: keyof typeof TEMPLATES) => {
    if (!(await mayLeaveForProject())) return;
    const name = newName.trim() || "my-project";
    requestProject({ kind: "new", template: key, projectName: name });
    setNewOpen(false);
    setNewName("my-project");
    onNavigateToCode();
  };

  return (
    <div className="h-full flex flex-col bg-studio-bg overflow-hidden">
      <div className="border-b border-studio-border px-6 py-4 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5">
          <FolderKanban className="h-5 w-5 text-primary" />
          <h1 className="text-base font-semibold text-foreground">
            Projects
          </h1>
          <span className="text-xs text-muted-foreground">
            {projects.length} saved
          </span>
          <Segmented
            size="sm"
            value={tab}
            onChange={setTab}
            className="ml-2"
            options={[
              { value: "projects", label: "Projects" },
              { value: "storage", label: "Storage", title: "What each module stores in this browser, and what you can delete" },
            ]}
          />
        </div>
        <div className="flex items-center gap-2">
          {hasFolderPicker && (
            <Button size="sm" variant="outline" onClick={() => void openProjectFolder()} className="gap-1.5" title="Open a project kept in a folder on this computer">
              <FolderOpen className="h-4 w-4" /> Open folder
            </Button>
          )}
          <Button size="sm" onClick={() => setNewOpen(true)} className="gap-1.5">
            <Plus className="h-4 w-4" /> New Project
          </Button>
        </div>
      </div>

      {tab === "storage" && <StorageView />}

      {tab === "projects" && <>
      <div className="px-6 py-3 border-b border-studio-border shrink-0">
        <div className="relative max-w-sm">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search projects..."
            className="h-9 pl-8 text-sm"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        {filtered.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-3 text-muted-foreground">
            <FolderKanban className="h-10 w-10 opacity-40" />
            {projects.length === 0 ? (
              <>
                <p className="text-sm">No projects yet</p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setNewOpen(true)}
                >
                  Create your first project
                </Button>
              </>
            ) : (
              <p className="text-sm">No projects match &quot;{search}&quot;</p>
            )}
          </div>
        ) : (
          <motion.div
            className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3"
            initial="hidden"
            animate="show"
            variants={{ show: { transition: { staggerChildren: 0.04 } } }}
          >
            {filtered.map((project) => {
              const isActive = project.id === activeId;
              const isRenaming = renamingId === project.id;
              const summary = (project.id && summaries.get(project.id)) || {
                data: 0, models: 0, code: 0, total: 0, datasetNames: [] as string[],
              };
              return (
                <motion.div
                  key={project.id}
                  variants={{ hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0 } }}
                  transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                  className={`group relative rounded-lg border transition-colors ${
                    isActive
                      ? "border-primary/50 bg-primary/5"
                      : "border-studio-border bg-studio-panel hover:border-primary/40 hover:bg-primary/5"
                  }`}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      !isRenaming && project.id && openProject(project.id)
                    }
                    onKeyDown={(e) => {
                      if (
                        (e.key === "Enter" || e.key === " ") &&
                        !isRenaming &&
                        project.id
                      ) {
                        e.preventDefault();
                        openProject(project.id);
                      }
                    }}
                    className="p-4 cursor-pointer active:scale-[0.99] transition-transform"
                  >
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <Folder className="h-5 w-5 shrink-0 text-primary/70" />
                      <div className="flex items-center gap-1">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            if (project.id) void openInDesktop(project.id, project.projectName);
                          }}
                          className="h-6 w-6 flex items-center justify-center rounded hover:bg-muted text-muted-foreground hover:text-foreground sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                          title="Open in DLWAY Desktop (train on this computer's GPU)"
                          aria-label={`Open ${project.projectName} in DLWAY Desktop`}
                        >
                          <MonitorUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            startRename(project);
                          }}
                          className="h-6 w-6 flex items-center justify-center rounded hover:bg-muted text-muted-foreground hover:text-foreground sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                          title="Rename"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(project);
                          }}
                          className="h-6 w-6 flex items-center justify-center rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                          title="Delete"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                        {project.id && <ProjectDetailsPopover projectId={project.id} onOpenProject={() => { if (project.id) void openProject(project.id); }}>
                          <button type="button" aria-label={`Project details for ${project.projectName}`} title="Project details" className="grid h-7 w-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"><Info aria-hidden="true" className="h-3.5 w-3.5" /></button>
                        </ProjectDetailsPopover>}
                      </div>
                    </div>

                    {isRenaming ? (
                      <Input
                        className="h-7 px-1.5 py-0.5 text-sm mb-1 border-primary"
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onBlur={() => project.id && commitRename(project.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && project.id)
                            commitRename(project.id);
                          if (e.key === "Escape") setRenamingId(null);
                        }}
                        autoFocus
                        onClick={(e) => e.stopPropagation()}
                      />
                    ) : (
                      <div className="text-sm font-medium text-foreground truncate mb-1">
                        {project.projectName}
                      </div>
                    )}

                    <div className="flex items-center gap-2 text-[11px] text-muted-foreground mb-2.5">
                      <span>{formatTimeAgo(project.updatedAt ?? 0)}</span>
                      {isActive && (
                        <span className="text-primary font-medium">
                          · Currently open
                        </span>
                      )}
                      {project.folderMissing && (
                        <span
                          className="text-destructive font-medium"
                          title="The folder this project was saved to was deleted from your computer. Opening it uses the copy kept in this browser."
                        >
                          · Folder deleted from disk
                        </span>
                      )}
                    </div>

                    {summary.total > 0 && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                        <span className="flex items-center gap-1" title="Datasets in this project">
                          <Database className="h-3 w-3" /> {plural(summary.data, "dataset")}
                        </span>
                        <span className="flex items-center gap-1" title="Models designed or trained in this project">
                          <Boxes className="h-3 w-3" /> {plural(summary.models, "model")}
                        </span>
                        <span className="flex items-center gap-1" title="Code files generated from models">
                          <FileCode2 className="h-3 w-3" /> {plural(summary.code, "generated file")}
                        </span>
                      </div>
                    )}
                    {summary.datasetNames.length > 0 && (
                      <p className="mt-2 truncate text-[11px] text-muted-foreground/80" title={summary.datasetNames.join(", ")}>
                        {summary.datasetNames.slice(0, 3).join(", ")}
                        {summary.datasetNames.length > 3 ? ` and ${summary.datasetNames.length - 3} more` : ""}
                      </p>
                    )}
                  </div>

                </motion.div>
              );
            })}
          </motion.div>
        )}
      </div>
      </>}

      {/* New Project dialog */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New Project</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Project name
              </label>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="my-project"
                className="mt-2"
                autoFocus
              />
            </div>
            <p className="rounded-md bg-muted/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground" data-testid="new-project-storage-note">
              {canSaveToFolder()
                ? "Picking a template asks where on your computer to save the project. You can cancel that prompt. The project is then kept in this browser only, and you can save it to a folder later from the Explorer."
                : `${NO_FOLDER_SUPPORT_EXPLANATION} Your project is kept in this browser's storage instead.`}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button className="flex items-center gap-2.5 p-3 rounded-lg border border-studio-border bg-studio-panel hover:border-primary/50 text-left" onClick={async () => {
                await createFromTemplate('empty');
                const { requestOpenView } = await import('@/lib/studioNavigation');
                requestOpenView({ view: 'research' });
              }}><FileCode2 className="h-5 w-5 text-primary" /><span className="text-sm font-medium">From research papers</span></button>
              {Object.entries(TEMPLATES).map(([key, tpl]) => (
                <button
                  key={key}
                  onClick={() =>
                    createFromTemplate(key as keyof typeof TEMPLATES)
                  }
                  className="flex items-center gap-2.5 p-3 rounded-lg border border-studio-border bg-studio-panel hover:border-primary/50 hover:bg-primary/5 transition-all text-left active:scale-[0.98]"
                >
                  {typeof tpl.icon === "string" ? (
                    <span className="text-lg shrink-0">{tpl.icon}</span>
                  ) : (
                    <tpl.icon className="h-5 w-5 shrink-0 text-primary" />
                  )}
                  <span className="text-sm font-medium text-foreground">
                    {tpl.name}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete &quot;{deleteTarget?.projectName}&quot;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This can&apos;t be undone. The project and all its files will
              be removed from this browser.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className={buttonVariants({ variant: "destructive" })}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
