"use client";

// The two choices the builder's header carries from the rest of the Studio: which Data Hub dataset
// the model trains on, and which runtime trains it. Both are pills that say the current choice and
// its state at a glance — whether a dataset is held in memory or read in pages, whether a kernel
// is ready — and open a short list.

import { useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { DataSource } from "@/lib/dataHub/types";
import { cn } from "@/lib/utils";
import { formatCompact } from "../datahub/ui/format";
import { Dot, Tag } from "../datahub/ui/hub";
import type { RemoteRuntimeStatus, RuntimeTarget } from "./types";

const PILL = "flex h-8 min-w-0 shrink items-center gap-2 rounded-[9px] border border-border bg-foreground/[0.03] px-2.5 text-left transition-colors hover:bg-foreground/[0.07]";

function sizeOf(source: DataSource): string {
  return source.access === "cursor" ? `${formatCompact(source.totalRows)} rows` : `${formatCompact(source.records.length)} × ${source.headers.length}`;
}

interface DatasetMenuProps {
  sources: DataSource[];
  activeId: string | null;
  onChange: (id: string | null) => void;
  onOpenDataHub: () => void;
}

export function DatasetMenu({ sources, activeId, onChange, onOpenDataHub }: DatasetMenuProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const active = sources.find((source) => source.id === activeId) ?? null;
  const needle = query.trim().toLowerCase();
  const listed = needle ? sources.filter((source) => source.name.toLowerCase().includes(needle)) : sources;

  const choose = (id: string | null) => {
    onChange(id);
    setOpen(false);
    setQuery("");
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={active ? `Dataset: ${active.name}` : "Dataset: none"} className={cn(PILL, "max-w-[300px]")}>
          <Dot tone={!active ? "neutral" : active.access === "cursor" ? "warn" : "success"} />
          {active ? (
            <>
              <span className="truncate text-[12.5px] font-semibold text-foreground">{active.name}</span>
              <span className="hidden shrink-0 font-mono text-[10.5px] text-muted-foreground @5xl:inline">
                {sizeOf(active)} · {active.access}
              </span>
            </>
          ) : (
            <span className="text-[12.5px] text-muted-foreground">No dataset</span>
          )}
          <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[340px] p-0">
        <div className="flex items-baseline justify-between gap-3 px-3.5 pb-2 pt-3">
          <span className="font-display text-[14px] font-semibold tracking-tight text-foreground">Data Hub</span>
          <span className="font-mono text-[10.5px] text-muted-foreground">{sources.length === 1 ? "1 dataset" : `${sources.length} datasets`}</span>
        </div>
        {sources.length > 6 && (
          <label className="relative mx-3 mb-2 block">
            <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search datasets"
              aria-label="Search datasets"
              className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-2 text-[12px] outline-none focus:border-primary/60"
            />
          </label>
        )}
        <ul className="max-h-[300px] overflow-y-auto px-1.5 pb-1.5">
          {listed.map((source) => {
            const current = source.id === activeId;
            return (
              <li key={source.id}>
                <button
                  type="button"
                  aria-current={current}
                  onClick={() => choose(source.id)}
                  className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-foreground/[0.05]", current && "bg-primary/[0.09]")}
                >
                  <Dot tone={source.access === "cursor" ? "warn" : "success"} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium text-foreground">{source.name}</span>
                    <span className="mt-0.5 block font-mono text-[10.5px] text-muted-foreground">{sizeOf(source)}</span>
                  </span>
                  <Tag tone={source.access === "cursor" ? "warn" : "success"} title={source.access === "cursor" ? "Read in pages — materialize a sample to train on it" : "Held in memory — trainable as it is"}>
                    {source.access}
                  </Tag>
                  {current && <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-primary" />}
                </button>
              </li>
            );
          })}
          {sources.length === 0 && <li className="px-2 py-5 text-center text-[12px] text-muted-foreground">This project has no datasets yet.</li>}
          {sources.length > 0 && listed.length === 0 && <li className="px-2 py-5 text-center text-[12px] text-muted-foreground">No dataset matches.</li>}
        </ul>
        <div className="flex items-center justify-between gap-2 border-t border-border px-2 py-1.5">
          <button
            type="button"
            disabled={!active}
            onClick={() => choose(null)}
            className="rounded-md px-2 py-1 text-[11.5px] text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
          >
            Use no dataset
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenDataHub();
            }}
            className="rounded-md px-2 py-1 text-[11.5px] font-medium text-primary hover:underline"
          >
            Open Data Hub →
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface RuntimeMenuProps {
  target: RuntimeTarget;
  remoteAttached: boolean;
  remoteStatus: RemoteRuntimeStatus;
  onChange: (target: RuntimeTarget) => void;
  onConnect: () => void;
}

export function RuntimeMenu({ target, remoteAttached, remoteStatus, onChange, onConnect }: RuntimeMenuProps) {
  const remote = target === "remote";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Training runtime: ${remote ? "Jupyter, Python" : "Browser, TF.js"}`}
          title={remote ? `Trains on the attached Jupyter kernel — ${remoteStatus}` : "Trains in this browser, on TF.js"}
          className={cn(PILL, "shrink-0")}
        >
          <Dot tone={!remote ? "success" : remoteStatus === "ready" ? "success" : remoteStatus === "error" ? "danger" : "warn"} />
          <span className="font-mono text-[11.5px] text-foreground/90">{remote ? "Jupyter" : "TF.js"}</span>
          <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[280px]">
        <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Train on</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => onChange("browser")} className="items-start gap-2.5">
          <Check aria-hidden className={cn("mt-0.5 h-3.5 w-3.5 shrink-0 text-primary", remote && "invisible")} />
          <span>
            <span className="block text-[12.5px] font-medium">Browser · TF.js</span>
            <span className="block text-[11.5px] text-muted-foreground">Trains in this tab, in a worker.</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!remoteAttached} onSelect={() => onChange("remote")} className="items-start gap-2.5">
          <Check aria-hidden className={cn("mt-0.5 h-3.5 w-3.5 shrink-0 text-primary", !remote && "invisible")} />
          <span>
            <span className="block text-[12.5px] font-medium">Jupyter · Python</span>
            <span className="block text-[11.5px] text-muted-foreground">{remoteAttached ? `Keras on the attached kernel — ${remoteStatus}.` : "No kernel is attached."}</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onConnect} className="pl-[34px] text-[12.5px]">
          {remoteAttached ? "Manage the Jupyter connection…" : "Connect a Jupyter kernel…"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
