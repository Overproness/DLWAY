import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { FolderKanban, Folder, Plus, Pencil, Trash2, Search } from "lucide-react";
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
  type SavedSession,
  getActiveProject,
  type StudioProject,
} from "@/lib/project-store";
import { TEMPLATES } from "@/components/studio/CodeEditor";

export function ProjectsView({
  onNavigateToCode,
}: {
  onNavigateToCode: () => void;
}) {
  const [projects, setProjects] = useState<SavedSession[]>([]);
  const [activeProject, setActiveProject] = useState<StudioProject | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SavedSession | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState("my-project");

  const refresh = useCallback(() => {
    setProjects(loadSavedProjects());
    setActiveId(getActiveProjectId());
    setActiveProject(getActiveProject());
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
  const activeAssets = Object.values(activeProject?.assets || {}).filter(
    (asset) => asset.status !== "archived",
  );
  const assetGroups = [
    {
      label: "Data",
      count: activeAssets.filter(
        (asset) =>
          asset.type === "dataSource" ||
          asset.type === "dataset" ||
          asset.type === "predictionDataset",
      ).length,
    },
    {
      label: "Models",
      count: activeAssets.filter(
        (asset) =>
          asset.type === "modelGraph" || asset.type === "modelArtifact",
      ).length,
    },
    {
      label: "Code",
      count: activeAssets.filter((asset) => asset.type === "generatedCode").length,
    },
  ];
  const lineageAssets = activeAssets
    .filter((asset) => asset.inputs.length || asset.outputs.length)
    .slice(0, 4);

  const openProject = (id: string) => {
    window.dispatchEvent(
      new CustomEvent("studio:openProject", { detail: { projectId: id } }),
    );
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
    await deleteProject(target.id);
    window.dispatchEvent(
      new CustomEvent("studio:projectDeleted", {
        detail: { projectId: target.id },
      }),
    );
    toast.info(`Deleted "${target.projectName}"`);
  };

  const createFromTemplate = (key: keyof typeof TEMPLATES) => {
    const name = newName.trim() || "my-project";
    window.dispatchEvent(
      new CustomEvent("studio:newProjectFromTemplate", {
        detail: { key, projectName: name },
      }),
    );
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

      {activeProject && (
        <div className="px-6 py-3 border-b border-studio-border bg-studio-panel/40 shrink-0">
          <div className="flex items-center justify-between gap-3 mb-2">
            <div>
              <div className="text-xs font-semibold text-foreground">
                {activeProject.name} assets
              </div>
              <div className="text-[11px] text-muted-foreground">
                {activeAssets.length} tracked project asset{activeAssets.length === 1 ? "" : "s"}
              </div>
            </div>
            <div className="flex gap-1.5">
              {assetGroups.map((group) => (
                <span
                  key={group.label}
                  className="rounded border border-studio-border bg-studio-bg px-2 py-1 text-[10px] text-muted-foreground"
                >
                  {group.label} {group.count}
                </span>
              ))}
            </div>
          </div>
          {lineageAssets.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {lineageAssets.map((asset) => (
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
          ) : (
            <p className="text-[11px] text-muted-foreground">
              Imported data and saved model graphs will appear here with lineage.
            </p>
          )}
        </div>
      )}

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
          <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
            {filtered.map((project) => {
              const isActive = project.id === activeId;
              const isRenaming = renamingId === project.id;
              return (
                <div
                  key={project.id}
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
                  className={`group relative rounded-lg border p-4 transition-all cursor-pointer ${
                    isActive
                      ? "border-primary/50 bg-primary/5"
                      : "border-studio-border bg-studio-panel hover:border-primary/40 hover:bg-primary/5"
                  }`}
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

                  <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                    <span>{formatTimeAgo(project.updatedAt ?? 0)}</span>
                    {isActive && (
                      <span className="text-primary font-medium">
                        · Currently open
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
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
              {Object.entries(TEMPLATES).map(([key, tpl]) => (
                <button
                  key={key}
                  onClick={() =>
                    createFromTemplate(key as keyof typeof TEMPLATES)
                  }
                  className="flex items-center gap-2.5 p-3 rounded-lg border border-studio-border bg-studio-panel hover:border-primary/50 hover:bg-primary/5 transition-all text-left"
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
