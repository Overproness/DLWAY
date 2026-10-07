import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { motion, AnimatePresence } from "framer-motion";
import {
  FolderKanban, Folder, Plus, Pencil, Trash2, Search, ChevronDown,
  Database, Boxes, FileCode2,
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
  type ProjectAsset,
  type StudioProject,
} from "@/lib/project-store";
import { TEMPLATES } from "@/components/studio/CodeEditor";
import { confirmLeaveProject } from "@/lib/pipelines/runtime/projectSwitchGuard";
import { requestProject } from "@/lib/studio/projectRequests";
import { requestRunner } from "@/lib/studio/runConsole";

function assetSummary(project: StudioProject | null) {
  const assets = Object.values(project?.assets || {}).filter((a) => a.status !== "archived");
  const data = assets.filter((a) => a.type === "dataSource" || a.type === "dataset" || a.type === "predictionDataset").length;
  const models = assets.filter((a) => a.type === "modelGraph" || a.type === "modelArtifact").length;
  const code = assets.filter((a) => a.type === "generatedCode").length;
  const lineage = assets.filter((a) => a.inputs.length || a.outputs.length).slice(0, 6);
  return { data, models, code, total: assets.length, lineage };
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
  const [expandedId, setExpandedId] = useState<string | null>(null);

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
        </div>
        <Button size="sm" onClick={() => setNewOpen(true)} className="gap-1.5">
          <Plus className="h-4 w-4" /> New Project
        </Button>
      </div>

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
              const isExpanded = expandedId === project.id;
              const summary = (project.id && summaries.get(project.id)) || {
                data: 0, models: 0, code: 0, total: 0, lineage: [] as ProjectAsset[],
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
                      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            startRename(project);
                          }}
                          className="h-6 w-6 flex items-center justify-center rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                          title="Rename"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(project);
                          }}
                          className="h-6 w-6 flex items-center justify-center rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive"
                          title="Delete"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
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
                    </div>

                    {summary.total > 0 && (
                      <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                        <span className="flex items-center gap-1"><Database className="h-3 w-3" /> {summary.data}</span>
                        <span className="flex items-center gap-1"><Boxes className="h-3 w-3" /> {summary.models}</span>
                        <span className="flex items-center gap-1"><FileCode2 className="h-3 w-3" /> {summary.code}</span>
                        {summary.lineage.length > 0 && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedId(isExpanded ? null : project.id || null);
                            }}
                            className="ml-auto flex items-center gap-0.5 text-muted-foreground hover:text-foreground transition-colors"
                          >
                            Details
                            <ChevronDown className={`h-3 w-3 transition-transform ${isExpanded ? "rotate-180" : ""}`} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <AnimatePresence initial={false}>
                    {isExpanded && summary.lineage.length > 0 && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="overflow-hidden border-t border-studio-border"
                      >
                        <div className="p-3 flex flex-wrap gap-1.5" onClick={(e) => e.stopPropagation()}>
                          {summary.lineage.map((asset) => (
                            <span
                              key={asset.id}
                              className="rounded bg-primary/8 px-2 py-1 text-[10px] text-primary"
                              title={`${asset.inputs.length} input(s), ${asset.outputs.length} output(s)`}
                            >
                              {asset.inputs.length > 0 ? `${asset.inputs.length} → ` : ""}
                              {asset.name}
                              {asset.outputs.length > 0 ? ` → ${asset.outputs.length}` : ""}
                            </span>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              );
            })}
          </motion.div>
        )}
      </div>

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
