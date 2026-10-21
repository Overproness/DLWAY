"use client";
import { useMemo, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Command, CommandInput } from "@/components/ui/command";
import { revealSearchDestination } from "@/lib/search/navigation";
import { searchFeatures } from "@/lib/search/catalog";
import type { SearchFilter, SearchResult } from "@/lib/search/types";
import { SearchResults } from "./SearchResults";
import { useAiPolicy } from "../ai/useAiPolicy";
import { useAccountStore } from "@/lib/account-store";

const filters: [SearchFilter, string][] = [["all", "All features"], ["modules", "Modules"], ["tools", "Tools"], ["settings", "Settings"]];
export function GlobalSearch({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [query, setQuery] = useState("");
  const [returnFocus] = useState(() => document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const navigated = useRef(false);
  const [filter, setFilter] = useState<SearchFilter>("all");
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState("");
  const userId = useAccountStore(state => state.user?.id);
  const policy = useAiPolicy();
  const results = useMemo(() => searchFeatures(query, filter, userId ? policy : null), [query, filter, policy, userId]);
  const openResult = async (result: SearchResult) => {
    try { await revealSearchDestination(result.destination); navigated.current = true; onOpenChange(false); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "This feature could not be opened."); }
  };
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent data-studio-search="" onCloseAutoFocus={event => { event.preventDefault(); if (!navigated.current && returnFocus?.isConnected) returnFocus.focus(); }} className="w-[calc(100vw-2rem)] max-w-2xl gap-0 overflow-hidden p-0 sm:max-w-2xl">
      <DialogTitle className="sr-only">Search Studio</DialogTitle>
      <DialogDescription className="sr-only">Find modules, tools, and settings. Use arrow keys and Enter to open a feature.</DialogDescription>
      <Command shouldFilter={false} label="Search Studio" onKeyDownCapture={event => { if (event.nativeEvent.isComposing && event.key === "Enter") { event.preventDefault(); event.stopPropagation(); } }}>
        <CommandInput autoFocus value={query} onValueChange={value => { setQuery(value); setOffset(0); setError(""); }} placeholder="Find a feature, tool, or module…" aria-label="Search Studio" className="pr-9" />
        <p className="px-4 py-2 text-xs text-muted-foreground">Find what Studio can do · search project files in the code editor</p>
        <div className="flex flex-wrap gap-1 border-b px-3 pb-2" aria-label="Result type">{filters.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => { setFilter(id); setOffset(0); }} className={`rounded-md px-2.5 py-1.5 text-xs ${filter === id ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}>{label}</button>)}</div>
        <SearchResults results={results} query={query} offset={offset} onPage={setOffset} onOpen={openResult} error={error} />
      </Command>
    </DialogContent>
  </Dialog>;
}
