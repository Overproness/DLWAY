"use client";

// The Search panel: find across every file in the project, and replace. Results are grouped by
// file; a result opens its file at the match. With replace on, each result shows what it becomes
// before anything changes, and a replacement edits the open buffers — saving writes them.

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CaseSensitive, ChevronRight, PanelLeftClose, Regex, Replace, WholeWord, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { plural } from "../datahub/ui/format";
import { HubButton } from "../datahub/ui/hub";
import { MicroLabel } from "../builder/ui";
import { baseName, parentPath } from "./files";
import { groupMatches, replaceInFiles, searchFiles, type SearchMatch, type SearchOptions } from "./search";
import { FileIcon } from "./FileIcon";
import { QuietIconButton } from "./ui";

interface SearchPanelProps {
  files: Record<string, string>;
  /** The panel is on screen; it takes the focus when it comes into view. */
  visible: boolean;
  onOpenMatch: (match: SearchMatch) => void;
  onReplace: (changed: Record<string, string>, count: number, fileCount: number) => void;
  onHidePanel: () => void;
}

const CONTEXT = 28;

/** The part of a long line around its match, so the match is always in view. */
function excerpt(match: SearchMatch): { before: string; hit: string; after: string } {
  const start = Math.max(0, match.matchStart - CONTEXT);
  const before = match.lineContent.slice(start, match.matchStart);
  return {
    // Indentation is not worth the room; a cut line says so.
    before: start > 0 ? `…${before}` : before.trimStart(),
    hit: match.lineContent.slice(match.matchStart, match.matchEnd),
    after: match.lineContent.slice(match.matchEnd, match.matchEnd + 120),
  };
}

function OptionToggle({ label, active, onClick, children }: { label: string; active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn("grid h-6 w-6 place-items-center rounded-[6px] transition-colors", active ? "bg-primary/[0.16] text-primary" : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground")}
    >
      {children}
    </button>
  );
}

export const SearchPanel = memo(function SearchPanel({ files, visible, onOpenMatch, onReplace, onHidePanel }: SearchPanelProps) {
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [replaceOn, setReplaceOn] = useState(false);
  const [options, setOptions] = useState<SearchOptions>({ matchCase: false, wholeWord: false, regex: false });
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [debounced, setDebounced] = useState({ query: "", files });
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (visible) input.current?.focus();
  }, [visible]);

  // Searching reads every line of every file; it waits for a pause in typing (and in edits).
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced({ query, files }), 200);
    return () => window.clearTimeout(timer);
  }, [query, files]);

  const outcome = useMemo(() => searchFiles(debounced.files, debounced.query, options), [debounced, options]);
  const groups = useMemo(() => (outcome.ok ? groupMatches(outcome.matches) : []), [outcome]);
  const toggle = (key: keyof SearchOptions) => setOptions((current) => ({ ...current, [key]: !current[key] }));

  const replace = (only?: string) => {
    const result = replaceInFiles(files, query, replacement, options, only ? new Set([only]) : undefined);
    if (result.count > 0) onReplace(result.files, result.count, result.fileCount);
  };

  return (
    <section aria-label="Search" className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 pl-3.5 pr-1.5">
        <MicroLabel>Search</MicroLabel>
        <span className="flex-1" />
        <QuietIconButton label={replaceOn ? "Hide replace" : "Replace"} active={replaceOn} onClick={() => setReplaceOn(!replaceOn)}>
          <Replace className="h-3.5 w-3.5" />
        </QuietIconButton>
        <QuietIconButton label="Hide the side panel" onClick={onHidePanel}>
          <PanelLeftClose className="h-3.5 w-3.5" />
        </QuietIconButton>
      </div>

      <div className="shrink-0 space-y-1.5 px-3 pb-2">
        <div className="flex h-8 items-center gap-0.5 rounded-lg border border-border bg-background pl-2.5 pr-1 transition-colors focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/15">
          <input
            ref={input}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setQuery("");
              if (event.key === "Enter") setDebounced({ query, files });
            }}
            placeholder="Search in files"
            aria-label="Search in files"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[12px] text-foreground outline-none placeholder:text-muted-foreground/70"
          />
          <OptionToggle label="Match case" active={options.matchCase} onClick={() => toggle("matchCase")}>
            <CaseSensitive className="h-3.5 w-3.5" />
          </OptionToggle>
          <OptionToggle label="Whole word" active={options.wholeWord} onClick={() => toggle("wholeWord")}>
            <WholeWord className="h-3.5 w-3.5" />
          </OptionToggle>
          <OptionToggle label="Regular expression" active={options.regex} onClick={() => toggle("regex")}>
            <Regex className="h-3.5 w-3.5" />
          </OptionToggle>
        </div>
        {replaceOn && (
          <div className="flex items-center gap-1.5">
            <div className="flex h-8 min-w-0 flex-1 items-center rounded-lg border border-border bg-background px-2.5 transition-colors focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/15">
              <input
                value={replacement}
                onChange={(event) => setReplacement(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) replace();
                }}
                placeholder={options.regex ? "Replace with, $1 for a group" : "Replace with"}
                aria-label="Replace with"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent text-[12px] text-foreground outline-none placeholder:text-muted-foreground/70"
              />
              {replacement && (
                <button type="button" onClick={() => setReplacement("")} aria-label="Clear the replacement" className="grid h-5 w-5 place-items-center rounded-md text-muted-foreground hover:text-foreground">
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <HubButton size="sm" variant="outline" disabled={!outcome.ok || groups.length === 0} onClick={() => replace()} title="Replace every match in every file (Ctrl+Enter)">
              All
            </HubButton>
          </div>
        )}
        {debounced.query && (
          <p aria-live="polite" className={cn("px-0.5 font-mono text-[10.5px]", outcome.ok ? "text-muted-foreground" : "text-hub-danger")}>
            {outcome.ok ? (outcome.matches.length === 0 ? "No results" : `${plural(outcome.matches.length, "result")} in ${plural(outcome.fileCount, "file")}`) : outcome.error}
          </p>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
        {!query && (
          <p className="px-3 py-6 text-center text-[12px] leading-relaxed text-muted-foreground">
            Searches the text of every file in the project, saved or not.
          </p>
        )}
        {groups.map(([fileName, matches]) => {
          const isCollapsed = collapsed.has(fileName);
          const folder = parentPath(fileName);
          return (
            <section key={fileName} aria-label={fileName} className="mb-0.5">
              <div className="group/file flex h-[26px] items-center rounded-md pr-1 transition-colors hover:bg-foreground/[0.04]">
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() =>
                    setCollapsed((current) => {
                      const next = new Set(current);
                      if (next.has(fileName)) next.delete(fileName);
                      else next.add(fileName);
                      return next;
                    })
                  }
                  className="flex min-w-0 flex-1 items-center gap-1.5 pl-1.5 text-left"
                >
                  <ChevronRight aria-hidden className={cn("h-3 w-3 shrink-0 text-muted-foreground transition-transform", !isCollapsed && "rotate-90")} />
                  <FileIcon path={fileName} />
                  <span className="truncate text-[12.5px] text-foreground/90">{baseName(fileName)}</span>
                  {folder && <span className="truncate font-mono text-[10.5px] text-muted-foreground/70">{folder}</span>}
                </button>
                {replaceOn && (
                  <button
                    type="button"
                    onClick={() => replace(fileName)}
                    title={`Replace the matches in ${baseName(fileName)}`}
                    aria-label={`Replace the matches in ${fileName}`}
                    className="mr-1 hidden h-5 w-5 place-items-center rounded-[5px] text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground group-hover/file:grid"
                  >
                    <Replace className="h-3 w-3" />
                  </button>
                )}
                <span className="shrink-0 rounded-full bg-foreground/[0.06] px-1.5 font-mono text-[10px] tabular-nums text-muted-foreground">{matches.length}</span>
              </div>
              {!isCollapsed && (
                <ul>
                  {matches.map((match, index) => {
                    const part = excerpt(match);
                    return (
                      <li key={index}>
                        <button
                          type="button"
                          onClick={() => onOpenMatch(match)}
                          title={`${fileName}:${match.lineNumber}`}
                          className="flex w-full items-baseline gap-2 rounded-md py-[3px] pl-[34px] pr-2 text-left transition-colors hover:bg-foreground/[0.05]"
                        >
                          <span className="w-7 shrink-0 text-right font-mono text-[10px] tabular-nums text-muted-foreground/70">{match.lineNumber}</span>
                          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                            {part.before}
                            {replaceOn ? (
                              <>
                                <del className="rounded-sm bg-hub-danger/[0.14] text-hub-danger decoration-hub-danger/60">{part.hit}</del>
                                <ins className="rounded-sm bg-hub-success/[0.14] text-hub-success no-underline">{replacement}</ins>
                              </>
                            ) : (
                              <mark className="rounded-sm bg-primary/[0.22] px-px text-foreground">{part.hit}</mark>
                            )}
                            {part.after}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
});
