import { memo, type ReactNode } from "react";
import { Minus, Plus, Undo2 } from "lucide-react";
import type { GitFileStatus } from "@/lib/git-service";
import { cn } from "@/lib/utils";
import { baseName, parentPath } from "../explorer/files";
import { FileIcon } from "../explorer/FileIcon";
import { GIT_LABEL, GitLetter } from "../explorer/ui";
import { RowIconButton, Section } from "./Section";

interface FileChangesListProps {
  title: string;
  files: GitFileStatus[];
  isStaged: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  emptyLabel: string;
  /** The file whose changes are showing in the editor area. */
  openPath: string | null;
  onOpenDiff: (f: GitFileStatus) => void;
  onStage: (f: GitFileStatus) => void;
  onUnstage: (f: GitFileStatus) => void;
  onDiscard: (f: GitFileStatus) => void;
  /** Stage all / unstage all, on the section's header. */
  sectionAction?: ReactNode;
}

/** One group of changed files (staged, or not). Memoized: the commit message and the branch menu
 *  change often and have nothing to do with the list. */
export const FileChangesList = memo(function FileChangesList({ title, files, isStaged, expanded, onToggleExpanded, emptyLabel, openPath, onOpenDiff, onStage, onUnstage, onDiscard, sectionAction }: FileChangesListProps) {
  return (
    <Section title={title} count={files.length} expanded={expanded} onToggle={onToggleExpanded} actions={sectionAction}>
      {files.length === 0 ? (
        <p className="py-1 pl-7 text-[11.5px] text-muted-foreground/80">{emptyLabel}</p>
      ) : (
        <ul>
          {files.map((file) => {
            const folder = parentPath(file.path);
            const open = openPath === file.path;
            return (
              <li key={`${isStaged ? "s" : "c"}:${file.path}`}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenDiff(file)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onOpenDiff(file);
                    }
                  }}
                  title={`${file.path}, show the changes`}
                  aria-label={`${file.path}, ${GIT_LABEL[file.status].toLowerCase()}, show the changes`}
                  className={cn(
                    "group/row flex h-[26px] cursor-pointer items-center gap-1.5 rounded-md pl-6 pr-1 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40",
                    open ? "bg-primary/[0.1]" : "hover:bg-foreground/[0.05]",
                  )}
                >
                  <FileIcon path={file.path} />
                  <span className={cn("truncate text-[12.5px]", file.status === "D" ? "text-muted-foreground line-through" : "text-foreground/90")}>{baseName(file.path)}</span>
                  {folder && <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted-foreground/70">{folder}</span>}
                  {!folder && <span className="flex-1" />}
                  <span className="hidden items-center gap-0.5 group-hover/row:flex group-focus-within/row:flex">
                    {!isStaged && (
                      <RowIconButton label="Discard the changes" onClick={() => onDiscard(file)}>
                        <Undo2 className="h-3 w-3" />
                      </RowIconButton>
                    )}
                    {isStaged ? (
                      <RowIconButton label="Unstage" onClick={() => onUnstage(file)}>
                        <Minus className="h-3 w-3" />
                      </RowIconButton>
                    ) : (
                      <RowIconButton label="Stage" onClick={() => onStage(file)}>
                        <Plus className="h-3 w-3" />
                      </RowIconButton>
                    )}
                  </span>
                  <GitLetter status={file.status} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
});
