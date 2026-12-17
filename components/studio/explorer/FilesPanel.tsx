"use client";

// The Files panel: the project's tree, a filter over it, and where the project lives.
//
// Each row says what the editor knows about its file — unsaved changes (a dot), git's letter since
// the last commit — so a changed file can be found without opening it, even inside a closed folder.
// Rows open on click, are renamed in place (F2) and deleted after a confirmation that says whether
// the file also goes from the folder on disk. The footer states where the work is kept: written to
// a folder on this computer, or kept in this browser only.

import { Fragment, memo, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight, Copy, FilePlus2, Files, FolderPlus, FolderUp, GitBranch, ListCollapse, MoreHorizontal, PanelLeftClose, Pencil, RefreshCw, Search, SplitSquareHorizontal, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { askStudioAgent } from "@/components/studio/ai/events";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import type { GitStatusCode } from "@/lib/git-service";
import { cn } from "@/lib/utils";
import { plural } from "../datahub/ui/format";
import { BROWSER_ONLY_EXPLANATION, NO_FOLDER_SUPPORT_EXPLANATION, canSaveToFolder } from "@/lib/studio/folderSupport";
import { Dot, HubButton } from "../datahub/ui/hub";
import { MicroLabel } from "../builder/ui";
import { baseName, filterTree, flattenFileTree, parentPath, type FileItem } from "./files";
import { FileIcon, FolderIcon } from "./FileIcon";
import { GitLetter, PaneMessage, QuietIconButton } from "./ui";

export type StorageState =
  | { kind: "disk"; folder: string }
  | { kind: "browser" }
  /** A folder was picked for this project, but this browser session has not been allowed to write to it yet. */
  | { kind: "reconnect"; folder: string };

export interface CreateRequest {
  kind: "file" | "folder";
  /** Changes for every request, so asking twice opens the field twice. */
  nonce: number;
}

interface FilesPanelProps {
  tree: FileItem[];
  expanded: string[];
  activeFile: string;
  modified: ReadonlySet<string>;
  gitStatuses: ReadonlyMap<string, GitStatusCode>;
  branch: string | null;
  storage: StorageState;
  createRequest: CreateRequest | null;
  getContent: (path: string) => string | undefined;
  onToggleFolder: (path: string) => void;
  onExpand: (paths: string[]) => void;
  onCollapseAll: () => void;
  onOpen: (path: string) => void;
  onOpenToSide: (path: string) => void;
  onCreate: (parent: string | null, name: string, kind: "file" | "folder") => void;
  onRename: (path: string, newName: string) => void;
  onDelete: (path: string, kind: "file" | "folder") => void;
  onHidePanel: () => void;
  onOpenSourceControl: () => void;
  onStorageAction: () => void;
  /** Files being dragged over the Explorer will land in this folder ("" for the top of the project); null when nothing is dragged. */
  dropTarget?: string | null;
  /** Opens a picker to copy files (or a whole folder) into `parent`. */
  onAddFiles?: (parent: string, folder?: boolean) => void;
  /** Reads the folder on disk again now. Only for a project kept in a folder. */
  onRefresh?: () => void;
}

type Editing = { mode: "rename"; path: string } | { mode: "create"; parent: string | null; kind: "file" | "folder" } | null;

interface RowAction {
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  danger?: boolean;
  separatorBefore?: boolean;
  run: () => void;
}

export const FilesPanel = memo(function FilesPanel(props: FilesPanelProps) {
  const { tree, expanded, activeFile, modified, gitStatuses, branch, storage, createRequest, getContent } = props;
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<Editing>(null);
  const [draft, setDraft] = useState("");
  const [pendingDelete, setPendingDelete] = useState<{ path: string; kind: "file" | "folder" } | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);

  // A New File / New Folder asked for from elsewhere (the command palette, a shortcut) opens the
  // field at the top of the tree.
  const [handledRequest, setHandledRequest] = useState<number | null>(null);
  if (createRequest && createRequest.nonce !== handledRequest) {
    setHandledRequest(createRequest.nonce);
    setEditing({ mode: "create", parent: null, kind: createRequest.kind });
    setDraft("");
    setFilter("");
  }

  const filtered = useMemo(() => filterTree(tree, filter), [tree, filter]);
  const fileCount = useMemo(() => flattenFileTree(tree).length, [tree]);
  const open = useMemo(() => new Set([...expanded, ...filtered.open]), [expanded, filtered.open]);
  // The row Tab lands on: the open file when it is showing, else the first row.
  const focusPath = useMemo(() => {
    const visible: string[] = [];
    const walk = (items: FileItem[]) => {
      for (const item of items) {
        visible.push(item.name);
        if (item.type === "folder" && open.has(item.name) && item.children) walk(item.children);
      }
    };
    walk(filtered.items);
    return visible.includes(activeFile) ? activeFile : (visible[0] ?? null);
  }, [filtered.items, open, activeFile]);
  // Folders that hold an unsaved file, so a closed folder still says there is something inside.
  const unsavedFolders = useMemo(() => {
    const folders = new Set<string>();
    for (const path of modified) {
      let folder = parentPath(path);
      while (folder) {
        folders.add(folder);
        folder = parentPath(folder);
      }
    }
    return folders;
  }, [modified]);

  const startCreate = (parent: string | null, kind: "file" | "folder") => {
    if (parent && !open.has(parent)) props.onExpand([parent]);
    setEditing({ mode: "create", parent, kind });
    setDraft("");
  };
  const startRename = (path: string) => {
    setEditing({ mode: "rename", path });
    setDraft(baseName(path));
  };
  const finishEditing = (commit: boolean) => {
    const current = editing;
    setEditing(null);
    if (!commit || !current || !draft.trim()) return;
    if (current.mode === "create") props.onCreate(current.parent, draft, current.kind);
    else if (draft.trim() !== baseName(current.path)) props.onRename(current.path, draft);
  };

  const copy = (text: string, what: string) => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => toast.success(`${what} copied`))
      .catch(() => toast.error(`Could not copy the ${what.toLowerCase()}`));
  };

  const actionsFor = (item: FileItem): RowAction[] =>
    item.type === "folder"
      ? [
          { label: "New file", icon: <FilePlus2 className="h-3.5 w-3.5" />, run: () => startCreate(item.name, "file") },
          { label: "New folder", icon: <FolderPlus className="h-3.5 w-3.5" />, run: () => startCreate(item.name, "folder") },
          ...(props.onAddFiles
            ? [
                { label: "Add files here…", icon: <Upload className="h-3.5 w-3.5" />, run: () => props.onAddFiles!(item.name) },
                { label: "Add a folder here…", icon: <FolderUp className="h-3.5 w-3.5" />, run: () => props.onAddFiles!(item.name, true) },
              ]
            : []),
          { label: "Rename", icon: <Pencil className="h-3.5 w-3.5" />, shortcut: "F2", separatorBefore: true, run: () => startRename(item.name) },
          { label: "Delete…", icon: <Trash2 className="h-3.5 w-3.5" />, shortcut: "Del", danger: true, run: () => setPendingDelete({ path: item.name, kind: "folder" }) },
          { label: "Copy path", icon: <Copy className="h-3.5 w-3.5" />, separatorBefore: true, run: () => copy(item.name, "Path") },
        ]
      : [
          { label: "Open", run: () => props.onOpen(item.name) },
          { label: "Ask AI about this", run: () => askStudioAgent({ prompt: `Help me with the project file at ${JSON.stringify(item.name)}. Inspect it only if file context is permitted.` }) },
          { label: "Open to the side", icon: <SplitSquareHorizontal className="h-3.5 w-3.5" />, run: () => props.onOpenToSide(item.name) },
          { label: "Rename", icon: <Pencil className="h-3.5 w-3.5" />, shortcut: "F2", separatorBefore: true, run: () => startRename(item.name) },
          { label: "Delete…", icon: <Trash2 className="h-3.5 w-3.5" />, shortcut: "Del", danger: true, run: () => setPendingDelete({ path: item.name, kind: "file" }) },
          { label: "Copy path", icon: <Copy className="h-3.5 w-3.5" />, separatorBefore: true, run: () => copy(item.name, "Path") },
          { label: "Copy contents", icon: <Copy className="h-3.5 w-3.5" />, run: () => copy(getContent(item.name) ?? "", "Contents") },
        ];

  // Arrow keys move between the rows that are showing; right and left open and close folders.
  const onTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.tagName === "INPUT") return;
    const rows = Array.from(treeRef.current?.querySelectorAll<HTMLElement>("[data-tree-row]") ?? []);
    const index = rows.indexOf(target.closest<HTMLElement>("[data-tree-row]") as HTMLElement);
    if (index < 0) return;
    const path = rows[index].dataset.path ?? "";
    const isFolder = rows[index].dataset.kind === "folder";
    const focus = (next: number) => rows[Math.max(0, Math.min(rows.length - 1, next))]?.focus();
    if (event.key === "ArrowDown") focus(index + 1);
    else if (event.key === "ArrowUp") focus(index - 1);
    else if (event.key === "Home") focus(0);
    else if (event.key === "End") focus(rows.length - 1);
    else if (event.key === "ArrowRight" && isFolder && !open.has(path)) props.onToggleFolder(path);
    else if (event.key === "ArrowLeft" && isFolder && open.has(path)) props.onToggleFolder(path);
    else if (event.key === "ArrowLeft" && parentPath(path)) rows.find((row) => row.dataset.path === parentPath(path))?.focus();
    else if (event.key === "F2") startRename(path);
    else if (event.key === "Delete") setPendingDelete({ path, kind: isFolder ? "folder" : "file" });
    else return;
    event.preventDefault();
  };

  const editField = (depth: number, placeholder: string, kind: "file" | "folder") => (
    <div className="flex h-[26px] items-center gap-1.5 pr-2" style={{ paddingLeft: 10 + depth * 14 + 14 }}>
      {kind === "folder" ? <FolderIcon path={draft || "folder"} open={false} /> : <FileIcon path={draft || "x.txt"} />}
      <input
        autoFocus
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finishEditing(true)}
        onKeyDown={(event) => {
          if (event.key === "Enter") finishEditing(true);
          if (event.key === "Escape") finishEditing(false);
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        spellCheck={false}
        className="h-[22px] min-w-0 flex-1 rounded-md border border-primary/60 bg-background px-1.5 font-mono text-[11.5px] text-foreground outline-none ring-2 ring-primary/15"
      />
    </div>
  );

  const renderItems = (items: FileItem[], depth: number): ReactNode =>
    items.map((item) => {
      const isFolder = item.type === "folder";
      const isOpen = isFolder && open.has(item.name);
      const renaming = editing?.mode === "rename" && editing.path === item.name;
      const creatingHere = editing?.mode === "create" && editing.parent === item.name;
      const active = !isFolder && item.name === activeFile;
      const unsaved = isFolder ? unsavedFolders.has(item.name) : modified.has(item.name);
      const git = isFolder ? undefined : gitStatuses.get(item.name);
      const actions = actionsFor(item);
      const name = baseName(item.name);

      const row = renaming ? (
        editField(depth, "New name", item.type)
      ) : (
        <div
          role="treeitem"
          data-tree-row
          data-path={item.name}
          data-kind={item.type}
          tabIndex={item.name === focusPath ? 0 : -1}
          aria-level={depth + 1}
          aria-expanded={isFolder ? isOpen : undefined}
          aria-selected={active}
          aria-label={`${name}${unsaved && !isFolder ? ", unsaved" : ""}${git ? `, ${git === "M" ? "modified" : git === "A" ? "added" : git === "U" ? "untracked" : "deleted"}` : ""}`}
          title={item.name}
          onClick={() => (isFolder ? props.onToggleFolder(item.name) : props.onOpen(item.name))}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            if (isFolder) props.onToggleFolder(item.name);
            else props.onOpen(item.name);
          }}
          className={cn(
            "group/row relative flex h-[26px] cursor-pointer select-none items-center gap-1.5 rounded-md pr-1 text-[12.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40",
            active ? "bg-primary/[0.1] text-foreground" : "text-foreground/80 hover:bg-foreground/[0.05] hover:text-foreground",
            isFolder && props.dropTarget === item.name && "bg-primary/[0.14] text-foreground ring-1 ring-primary/50",
          )}
          style={{ paddingLeft: 10 + depth * 14 }}
        >
          {/* Indent guides, one per level above this row. */}
          {Array.from({ length: depth }, (_, level) => (
            <span key={level} aria-hidden className="absolute inset-y-0 w-px bg-border/70" style={{ left: 16 + level * 14 }} />
          ))}
          {isFolder ? (
            <>
              <ChevronRight aria-hidden className={cn("h-3 w-3 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-90")} />
              <FolderIcon path={item.name} open={isOpen} />
            </>
          ) : (
            <>
              <span aria-hidden className="w-3 shrink-0" />
              <FileIcon path={item.name} />
            </>
          )}
          <span className={cn("min-w-0 flex-1 truncate", active && "font-medium")}>{name}</span>
          {!isFolder && item.note && (
            <span title="Not loaded into the editor" className="shrink-0 font-mono text-[10px] text-muted-foreground/70">
              {item.note}
            </span>
          )}
          {/* While this row's "more actions" menu is open the pointer is over the menu, not the row, so the buttons
              must stay on screen: the menu is placed beside the button, and a button that is not displayed has no place. */}
          <span className="flex shrink-0 items-center gap-1 group-hover/row:hidden group-focus-within/row:hidden group-has-[[data-state=open]]/row:hidden">
            {unsaved && <span aria-hidden title={isFolder ? "Holds unsaved changes" : "Unsaved changes"} className={cn("h-1.5 w-1.5 rounded-full", isFolder ? "bg-primary/50" : "bg-primary")} />}
            {git && <GitLetter status={git} />}
          </span>
          <span className="hidden shrink-0 items-center group-hover/row:flex group-focus-within/row:flex group-has-[[data-state=open]]/row:flex">
            {isFolder && (
              <button
                type="button"
                tabIndex={-1}
                title={`New file in ${name}`}
                aria-label={`New file in ${name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  startCreate(item.name, "file");
                }}
                className="grid h-5 w-5 place-items-center rounded-[5px] text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground"
              >
                <FilePlus2 className="h-3 w-3" />
              </button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  tabIndex={-1}
                  title="More actions"
                  aria-label={`More actions for ${name}`}
                  onClick={(event) => event.stopPropagation()}
                  className="grid h-5 w-5 place-items-center rounded-[5px] text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuTrigger>
              {/* The menu is inside the row in React's tree, so its clicks and keys would reach the row. */}
              <DropdownMenuContent align="start" className="w-52 text-xs" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                {actions.map((action) => (
                  <Fragment key={action.label}>
                    {action.separatorBefore && <DropdownMenuSeparator />}
                    <DropdownMenuItem onSelect={action.run} className={cn("gap-2 text-xs", action.danger && "text-hub-danger focus:text-hub-danger")}>
                      <span className="grid w-3.5 shrink-0 place-items-center text-muted-foreground">{action.icon}</span>
                      {action.label}
                      {action.shortcut && <span className="ml-auto font-mono text-[10px] text-muted-foreground">{action.shortcut}</span>}
                    </DropdownMenuItem>
                  </Fragment>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        </div>
      );

      return (
        <Fragment key={item.name}>
          {renaming ? (
            row
          ) : (
            <ContextMenu>
              <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
              <ContextMenuContent className="w-52 text-xs">
                {actions.map((action) => (
                  <Fragment key={action.label}>
                    {action.separatorBefore && <ContextMenuSeparator />}
                    <ContextMenuItem onSelect={action.run} className={cn("gap-2 text-xs", action.danger && "text-hub-danger focus:text-hub-danger")}>
                      <span className="grid w-3.5 shrink-0 place-items-center text-muted-foreground">{action.icon}</span>
                      {action.label}
                      {action.shortcut && <span className="ml-auto font-mono text-[10px] text-muted-foreground">{action.shortcut}</span>}
                    </ContextMenuItem>
                  </Fragment>
                ))}
              </ContextMenuContent>
            </ContextMenu>
          )}
          {isFolder && creatingHere && editField(depth + 1, editing.kind === "file" ? "File name, e.g. utils.py" : "Folder name", editing.kind)}
          {isOpen && item.children && renderItems(item.children, depth + 1)}
        </Fragment>
      );
    });

  const creatingAtRoot = editing?.mode === "create" && editing.parent === null;
  const deleting = pendingDelete;
  const deletingFiles = deleting?.kind === "folder" ? countUnder(tree, deleting.path) : 0;

  return (
    // A container: when the panel is dragged narrow, the header drops its label, then "Collapse all".
    <section aria-label="Files" className="@container flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-0.5 pl-1.5 pr-1.5 @[11.75rem]:pl-3.5">
        <span className="hidden items-center gap-1 @[11.75rem]:flex">
          <MicroLabel>Files</MicroLabel>
          <span className="font-mono text-[10px] text-muted-foreground/70">{fileCount}</span>
        </span>
        <span className="flex-1" />
        <QuietIconButton label="New file" onClick={() => startCreate(null, "file")}>
          <FilePlus2 className="h-3.5 w-3.5" />
        </QuietIconButton>
        <QuietIconButton label="New folder" onClick={() => startCreate(null, "folder")}>
          <FolderPlus className="h-3.5 w-3.5" />
        </QuietIconButton>
        {props.onAddFiles && (
          <QuietIconButton label="Add files (or drop or paste them here)" onClick={() => props.onAddFiles!("")} className="hidden @[10rem]:grid">
            <Upload className="h-3.5 w-3.5" />
          </QuietIconButton>
        )}
        {props.onRefresh && (
          <QuietIconButton label="Read the folder again" onClick={props.onRefresh} className="hidden @[10rem]:grid">
            <RefreshCw className="h-3.5 w-3.5" />
          </QuietIconButton>
        )}
        <QuietIconButton label="Collapse all folders" onClick={props.onCollapseAll} disabled={expanded.length === 0} className="hidden @[8.5rem]:grid">
          <ListCollapse className="h-3.5 w-3.5" />
        </QuietIconButton>
        <QuietIconButton label="Hide the side panel" onClick={props.onHidePanel}>
          <PanelLeftClose className="h-3.5 w-3.5" />
        </QuietIconButton>
      </div>

      {fileCount > 0 && (
        <div className="shrink-0 px-3 pb-2">
          <label className="relative block">
            <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setFilter("");
              }}
              placeholder="Filter files"
              aria-label="Filter files"
              className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-7 text-[12px] text-foreground outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-primary/60 focus:ring-2 focus:ring-primary/15 [&::-webkit-search-cancel-button]:hidden"
            />
            {filter && (
              <button type="button" onClick={() => setFilter("")} aria-label="Clear the filter" className="absolute right-1.5 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:text-foreground">
                <X className="h-3 w-3" />
              </button>
            )}
          </label>
        </div>
      )}

      <div
        ref={treeRef}
        role="tree"
        aria-label="Project files"
        data-file-drop-root
        onKeyDown={onTreeKeyDown}
        className={cn("min-h-0 flex-1 overflow-y-auto px-1.5 pb-3 transition-colors", props.dropTarget === "" && "bg-primary/[0.05] outline-dashed outline-1 -outline-offset-4 outline-primary/50")}
      >
        {creatingAtRoot && editField(0, editing.kind === "file" ? "File name, e.g. train.py" : "Folder name", editing.kind)}
        {fileCount === 0 && tree.length === 0 && !creatingAtRoot ? (
          <PaneMessage
            title="No files yet"
            action={
              <>
                <HubButton size="sm" variant="outline" onClick={() => startCreate(null, "file")}>
                  <FilePlus2 aria-hidden className="h-3 w-3" /> New file
                </HubButton>
                <HubButton size="sm" variant="outline" onClick={() => startCreate(null, "folder")}>
                  <FolderPlus aria-hidden className="h-3 w-3" /> New folder
                </HubButton>
              </>
            }
          >
            Files you make here are kept with the project. Drop or paste files here to add them.
          </PaneMessage>
        ) : filter && filtered.items.length === 0 ? (
          <p className="px-3 py-6 text-center text-[12px] text-muted-foreground">No file matches “{filter.trim()}”.</p>
        ) : (
          renderItems(filtered.items, 0)
        )}
      </div>

      <StorageFooter storage={storage} branch={branch} fileCount={fileCount} unsaved={modified.size} onStorageAction={props.onStorageAction} onOpenSourceControl={props.onOpenSourceControl} />

      <AlertDialog open={!!deleting} onOpenChange={(next) => !next && setPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting ? baseName(deleting.path) : ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting?.kind === "folder" ? `The folder ${deleting.path} and ${plural(deletingFiles, "file")} in it are` : `${deleting?.path ?? "The file"} is`} removed from the project
              {storage.kind === "disk" ? `, and deleted from the folder “${storage.folder}” on your computer. That can’t be undone.` : ". The project is kept in this browser, so there is no other copy to restore it from."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              onClick={() => {
                if (deleting) props.onDelete(deleting.path, deleting.kind);
                setPendingDelete(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
});

function countUnder(tree: FileItem[], folder: string): number {
  const prefix = `${folder}/`;
  return flattenFileTree(tree).filter((file) => file.name.startsWith(prefix)).length;
}

function StorageFooter({
  storage,
  branch,
  fileCount,
  unsaved,
  onStorageAction,
  onOpenSourceControl,
}: {
  storage: StorageState;
  branch: string | null;
  fileCount: number;
  unsaved: number;
  onStorageAction: () => void;
  onOpenSourceControl: () => void;
}) {
  const where =
    storage.kind === "disk"
      ? { tone: "success" as const, text: `On disk · ${storage.folder}`, title: `Saving writes to the folder “${storage.folder}” on this computer.` }
      : storage.kind === "reconnect"
        ? { tone: "warn" as const, text: `${storage.folder} · not connected`, title: "This project was opened from a folder. This browser session needs your permission to write to it again." }
        : { tone: "neutral" as const, text: "In this browser", title: canSaveToFolder() ? BROWSER_ONLY_EXPLANATION : `${BROWSER_ONLY_EXPLANATION} ${NO_FOLDER_SUPPORT_EXPLANATION}` };
  return (
    <div className="shrink-0 border-t border-border/70 px-3.5 py-2">
      <div className="flex items-center gap-2">
        <Dot tone={where.tone} />
        <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-muted-foreground" title={where.title}>
          {where.text}
        </span>
        {branch && (
          <button type="button" onClick={onOpenSourceControl} title="Open Source Control" className="flex min-w-0 shrink items-center gap-1 rounded-md px-1 py-0.5 font-mono text-[10.5px] text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground">
            <GitBranch aria-hidden className="h-3 w-3 shrink-0" />
            <span className="truncate">{branch}</span>
          </button>
        )}
      </div>
      <div className="mt-1 flex flex-col items-start gap-0.5 pl-[14px] @[13rem]:flex-row @[13rem]:items-center @[13rem]:gap-2">
        <span className="min-w-0 max-w-full truncate font-mono text-[10.5px] text-muted-foreground/80 @[13rem]:flex-1">
          <Files aria-hidden className="mr-1 inline h-3 w-3 align-[-2px]" />
          {plural(fileCount, "file")}
          {unsaved > 0 && <span className="text-primary"> · {unsaved} unsaved</span>}
        </span>
        {storage.kind !== "disk" && (storage.kind === "reconnect" || canSaveToFolder()) && (
          <button type="button" onClick={onStorageAction} className="text-left text-[11px] font-medium text-primary hover:underline @[13rem]:shrink-0 @[13rem]:whitespace-nowrap">
            {storage.kind === "reconnect" ? "Reconnect" : "Keep in a folder…"}
          </button>
        )}
      </div>
    </div>
  );
}
