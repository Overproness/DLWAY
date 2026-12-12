"use client";

// One editor pane: its tabs, the path of the file it shows with where the cursor is, and Monaco.
// With the editor split there are two panes; both list the same open files and each shows its own.

import { memo, useEffect, useMemo, useRef, type ReactNode } from "react";
import Editor, { type BeforeMount, type EditorProps, type OnMount } from "@monaco-editor/react";
import "@/lib/net/monacoLoader";
import { Check, Columns2, Database, Loader2, Save, X } from "lucide-react";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { baseName, displayLanguage } from "./files";
import { useCursorPosition, type PaneId } from "./editorStatus";
import { FileIcon } from "./FileIcon";
import { QuietIconButton } from "./ui";

export interface TabActions {
  select: (path: string) => void;
  close: (path: string) => void;
  closeOthers: (path: string) => void;
  closeToRight: (path: string) => void;
  closeSaved: () => void;
  closeAll: () => void;
  openToSide: (path: string) => void;
  copyPath: (path: string) => void;
  reveal: (path: string) => void;
}

interface EditorPaneProps {
  pane: PaneId;
  file: string;
  tabs: string[];
  projectName: string;
  modified: ReadonlySet<string>;
  value: string;
  language: string;
  theme: string;
  options: EditorProps["options"];
  /** The pane the person last typed in, when the editor is split. */
  focused: boolean;
  split: boolean;
  tabSize: number;
  savedFlash: boolean;
  /** Errors and warnings Monaco reports for the file shown. */
  problems: { errors: number; warnings: number };
  /** Inserts the dataset snippet at the cursor; null when there is no dataset or the file takes none. */
  snippet: { label: string; title: string; onInsert: () => void } | null;
  tabActions: TabActions;
  onToggleSplit: () => void;
  onSave: () => void;
  onShowProblems: () => void;
  onChange: (value: string) => void;
  beforeMount: BeforeMount;
  onMount: OnMount;
  empty: ReactNode;
  /** Shown instead of the text editor (a notebook). */
  body?: ReactNode;
  /** The other way of looking at this file, offered beside its path. */
  alternate?: { label: string; onSelect: () => void } | null;
}

/** Tabs whose file names repeat show the folder too, so "src/index.js" and "index.js" differ. */
function useTabLabels(tabs: string[]): Map<string, string | null> {
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const tab of tabs) counts.set(baseName(tab), (counts.get(baseName(tab)) ?? 0) + 1);
    return new Map(tabs.map((tab) => [tab, (counts.get(baseName(tab)) ?? 0) > 1 ? tab.slice(0, Math.max(0, tab.length - baseName(tab).length - 1)) || "./" : null]));
  }, [tabs]);
}

function CursorReadout({ pane }: { pane: PaneId }) {
  const cursor = useCursorPosition(pane);
  return (
    <span className="tabular-nums" title="Line and column of the cursor">
      Ln {cursor.line}, Col {cursor.col}
      {cursor.selected > 0 && <span className="text-muted-foreground/70"> ({cursor.selected} selected)</span>}
    </span>
  );
}

export const EditorPane = memo(function EditorPane(props: EditorPaneProps) {
  const { pane, file, tabs, projectName, modified, tabActions, problems } = props;
  const labels = useTabLabels(tabs);
  const strip = useRef<HTMLDivElement>(null);

  // The tab of the file shown is kept in view as files open and the strip scrolls.
  useEffect(() => {
    if (!file) return;
    strip.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(file)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [file, tabs.length]);

  const segments = file ? file.split("/") : [];

  return (
    <div className="@container flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex h-[38px] shrink-0 items-stretch border-b border-border/70 bg-card/40">
        <div ref={strip} role="tablist" aria-label={pane === "primary" ? "Open files" : "Open files, right pane"} className="flex min-w-0 flex-1 items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {tabs.map((tab, index) => {
            const active = tab === file;
            const unsaved = modified.has(tab);
            const folder = labels.get(tab);
            return (
              <ContextMenu key={tab}>
                <ContextMenuTrigger asChild>
                  <div
                    data-tab={tab}
                    role="tab"
                    tabIndex={active ? 0 : -1}
                    aria-selected={active}
                    title={tab}
                    onClick={() => tabActions.select(tab)}
                    onAuxClick={(event) => {
                      if (event.button === 1) tabActions.close(tab);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                        const next = tabs[(index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
                        tabActions.select(next);
                        strip.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(next)}"]`)?.focus();
                        event.preventDefault();
                      } else if (event.key === "Delete") {
                        tabActions.close(tab);
                      }
                    }}
                    className={cn(
                      "group/tab relative flex max-w-[240px] shrink-0 cursor-pointer select-none items-center gap-2 border-r border-border/50 pl-3 pr-1.5 text-[12.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40",
                      active ? "bg-background text-foreground" : "text-muted-foreground hover:bg-foreground/[0.03] hover:text-foreground",
                    )}
                  >
                    {active && <span aria-hidden className={cn("absolute inset-x-0 bottom-0 h-[2px]", props.focused || !props.split ? "hub-gradient" : "bg-foreground/20")} />}
                    <FileIcon path={tab} />
                    <span className="truncate">{baseName(tab)}</span>
                    {folder && <span className="truncate font-mono text-[10px] text-muted-foreground/70">{folder}</span>}
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={(event) => {
                        event.stopPropagation();
                        tabActions.close(tab);
                      }}
                      title={unsaved ? "Unsaved changes, close" : "Close"}
                      aria-label={`Close ${baseName(tab)}${unsaved ? ", unsaved" : ""}`}
                      className="group/close grid h-5 w-5 shrink-0 place-items-center rounded-[5px] text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
                    >
                      {unsaved ? (
                        <>
                          <span aria-hidden className="h-2 w-2 rounded-full bg-primary group-hover/close:hidden" />
                          <X aria-hidden className="hidden h-3 w-3 group-hover/close:block" />
                        </>
                      ) : (
                        <X aria-hidden className={cn("h-3 w-3", !active && "opacity-0 group-hover/tab:opacity-100")} />
                      )}
                    </button>
                  </div>
                </ContextMenuTrigger>
                <ContextMenuContent className="w-52 text-xs">
                  <ContextMenuItem onSelect={() => tabActions.close(tab)} className="text-xs">
                    Close
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => tabActions.closeOthers(tab)} disabled={tabs.length < 2} className="text-xs">
                    Close others
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => tabActions.closeToRight(tab)} disabled={index === tabs.length - 1} className="text-xs">
                    Close to the right
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={tabActions.closeSaved} className="text-xs">
                    Close saved
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={tabActions.closeAll} className="text-xs">
                    Close all
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem onSelect={() => tabActions.openToSide(tab)} className="text-xs">
                    Open to the side
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => tabActions.reveal(tab)} className="text-xs">
                    Show in Files
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => tabActions.copyPath(tab)} className="text-xs">
                    Copy path
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-0.5 border-l border-border/50 px-1.5">
          {pane === "primary" ? (
            <>
              <QuietIconButton label={props.split ? "Close the split (Ctrl+\\)" : "Split the editor (Ctrl+\\)"} active={props.split} onClick={props.onToggleSplit}>
                <Columns2 className="h-3.5 w-3.5" />
              </QuietIconButton>
              <QuietIconButton label="Save (Ctrl+S)" onClick={props.onSave} disabled={!file}>
                {props.savedFlash ? <Check className="h-3.5 w-3.5 text-hub-success" /> : <Save className="h-3.5 w-3.5" />}
              </QuietIconButton>
            </>
          ) : (
            <QuietIconButton label="Close this pane" onClick={props.onToggleSplit}>
              <X className="h-3.5 w-3.5" />
            </QuietIconButton>
          )}
        </div>
      </div>

      {file ? (
        <>
          <div className="flex h-7 shrink-0 items-center gap-3 border-b border-border/50 bg-background px-3 font-mono text-[11px] text-muted-foreground">
            <nav aria-label="File path" className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
              <span className="shrink-0 text-muted-foreground/80">{projectName}</span>
              {segments.map((segment, index) => (
                <span key={index} className="flex min-w-0 items-center gap-1">
                  <span aria-hidden className="text-muted-foreground/40">/</span>
                  <span className={cn("truncate", index === segments.length - 1 && "text-foreground/90")}>{segment}</span>
                </span>
              ))}
            </nav>
            {props.alternate && (
              <button type="button" onClick={props.alternate.onSelect} className="shrink-0 rounded-md px-1.5 py-0.5 text-primary transition-colors hover:bg-primary/[0.1]">
                {props.alternate.label}
              </button>
            )}
            {props.snippet && !props.body && (
              <button
                type="button"
                onClick={props.snippet.onInsert}
                title={props.snippet.title}
                className="hidden shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-primary transition-colors hover:bg-primary/[0.1] @lg:flex"
              >
                <Database aria-hidden className="h-3 w-3" />
                {props.snippet.label}
              </button>
            )}
            {(problems.errors > 0 || problems.warnings > 0) && (
              <button type="button" onClick={props.onShowProblems} title="Show the problems" className="flex shrink-0 items-center gap-1.5 rounded-md px-1 py-0.5 transition-colors hover:bg-foreground/[0.05] hover:text-foreground">
                {problems.errors > 0 && <span className="text-hub-danger">{problems.errors} ✕</span>}
                {problems.warnings > 0 && <span className="text-hub-warn">{problems.warnings} warning{problems.warnings === 1 ? "" : "s"}</span>}
              </button>
            )}
            <span className="hidden shrink-0 items-center gap-3 @xl:flex">
              <CursorReadout pane={pane} />
              <span className="hidden @3xl:inline">Spaces: {props.tabSize}</span>
              <span className="hidden @3xl:inline">UTF-8</span>
            </span>
            <span className="shrink-0 text-foreground/75">{displayLanguage(file)}</span>
          </div>
          <div className="min-h-0 flex-1 bg-background">
            {props.body ?? (
            <Editor
              height="100%"
              // Both panes and layout changes share a file's model. Disposing it while the other pane
              // still shows it crashes Monaco's view.
              keepCurrentModel
              path={file}
              language={props.language}
              value={props.value}
              theme={props.theme}
              options={props.options}
              onChange={(value) => props.onChange(value ?? "")}
              beforeMount={props.beforeMount}
              onMount={props.onMount}
              loading={
                <div className="flex h-full items-center justify-center gap-2 text-[12px] text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading the editor…
                </div>
              }
            />
            )}
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 bg-background">{props.empty}</div>
      )}
    </div>
  );
});
