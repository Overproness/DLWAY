"use client";
import { Fragment } from "react";
import { ArrowUpRight, Search } from "lucide-react";
import { CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { VIEW_TITLES } from "@/lib/studio/views";
import { highlightRanges } from "@/lib/search/matching";
import type { SearchResult } from "@/lib/search/types";

function Highlight({ text, query }: { text: string; query: string }) {
  const ranges = highlightRanges(text, query);
  return <>{ranges.map(([start, end], index) => <Fragment key={index}>{text.slice(index ? ranges[index - 1][1] : 0, start)}<mark className="bg-primary/15 text-inherit">{text.slice(start, end)}</mark></Fragment>)}{text.slice(ranges.at(-1)?.[1] ?? 0)}</>;
}

export function SearchResults({ results, query, offset, onPage, onOpen, error }: {
  results: SearchResult[]; query: string; offset: number;
  onPage: (offset: number) => void; onOpen: (result: SearchResult) => void; error?: string;
}) {
  const total = results.length;
  const pageOffset = Math.min(offset, Math.max(0, Math.floor((total - 1) / 50) * 50));
  const shown = results.slice(pageOffset, pageOffset + 50);
  return <>
    <CommandList className="max-h-[min(55dvh,440px)]" aria-label="Search results">
      <CommandGroup heading={query.trim() ? "Features" : "Browse Studio"}>
        {shown.map(result => <CommandItem key={result.document.id} value={result.document.id} onSelect={() => onOpen(result)} className="items-start gap-3 px-3 py-3 data-[selected=true]:bg-primary/10 data-[selected=true]:text-foreground">
          <Search className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2"><span className="min-w-0 break-words font-medium"><Highlight text={result.document.title} query={query} /></span><span className="shrink-0 text-xs text-muted-foreground">{result.document.kind}</span></div>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{result.document.module === "transform" ? "Transform · Data Hub" : VIEW_TITLES[result.document.module]}{result.document.location ? ` / ${result.document.location}` : ""}</p>
            {result.document.description && <p className="mt-1 line-clamp-2 break-words text-xs leading-relaxed text-muted-foreground"><Highlight text={result.document.description} query={query} /></p>}
          </div><ArrowUpRight className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </CommandItem>)}
      </CommandGroup>
      {!shown.length && <p className="px-5 py-8 text-center text-sm text-muted-foreground">No matching features. Try a module name or a task such as “imputation”.</p>}
      {error && <p role="alert" className="px-4 py-2 text-xs text-destructive">{error}</p>}
    </CommandList>
    <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground" role="status" aria-live="polite">
      <span>{total > 0 ? `${pageOffset + 1}–${Math.min(pageOffset + 50, total)} of ${total} features` : ""}</span>
      <div className="flex gap-3">{pageOffset > 0 && <button type="button" onClick={() => onPage(Math.max(0, pageOffset - 50))} className="text-primary hover:underline">Previous 50</button>}{total > pageOffset + 50 && <button type="button" onClick={() => onPage(pageOffset + 50)} className="text-primary hover:underline">Next 50</button>}</div>
    </div>
  </>;
}
