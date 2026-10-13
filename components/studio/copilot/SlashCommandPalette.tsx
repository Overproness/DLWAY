"use client";

import { useEffect, useMemo, useState } from "react";
import type { SlashCommand } from "@/lib/copilot/types";
import { cn } from "@/lib/utils";

export function SlashCommandPalette({
  commands,
  query,
  onSelect,
}: {
  commands: SlashCommand[];
  query: string;
  onSelect: (command: SlashCommand) => void;
}) {
  const filtered = useMemo(() => {
    const q = query.toLowerCase();
    return commands.filter((c) => c.name.startsWith(q) || c.aliases.some((a) => a.startsWith(q))).slice(0, 8);
  }, [commands, query]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [prevQuery, setPrevQuery] = useState(query);
  if (query !== prevQuery) {
    setPrevQuery(query);
    setActiveIndex(0);
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (filtered.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % filtered.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        onSelect(filtered[activeIndex]);
      }
    }
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [filtered, activeIndex, onSelect]);

  if (filtered.length === 0) return null;

  return (
    <div role="listbox" aria-label="Commands" className="absolute bottom-full left-2 right-2 z-10 mb-1.5 overflow-hidden rounded-[11px] border border-border bg-popover p-1 shadow-[0_12px_32px_hsl(240_20%_4%/0.22)]">
      {filtered.map((cmd, i) => (
        <button
          key={cmd.name}
          type="button"
          role="option"
          aria-selected={i === activeIndex}
          onMouseDown={(e) => {
            e.preventDefault();
            onSelect(cmd);
          }}
          className={cn("flex w-full items-baseline gap-2 rounded-[7px] px-2 py-1.5 text-left transition-colors", i === activeIndex ? "bg-primary/[0.12]" : "hover:bg-foreground/[0.05]")}
        >
          <span className="shrink-0 font-mono text-[11.5px] text-primary">
            /{cmd.name}
            {cmd.args ? <span className="text-muted-foreground"> {cmd.args}</span> : null}
          </span>
          <span className="min-w-0 truncate text-[11.5px] text-muted-foreground">{cmd.description}</span>
        </button>
      ))}
    </div>
  );
}
