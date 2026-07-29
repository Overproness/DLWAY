"use client";

import { useEffect, useMemo, useState } from "react";
import type { SlashCommand } from "@/lib/copilot/types";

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
    <div className="absolute bottom-full left-2 right-2 mb-1 rounded-md border border-studio-border bg-studio-panel shadow-lg overflow-hidden z-10">
      {filtered.map((cmd, i) => (
        <button
          key={cmd.name}
          onMouseDown={(e) => {
            e.preventDefault();
            onSelect(cmd);
          }}
          className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-left ${i === activeIndex ? "bg-primary/15" : "hover:bg-muted/40"}`}
        >
          <span className="text-[11px] font-mono text-primary shrink-0">
            /{cmd.name}
            {cmd.args ? ` ${cmd.args}` : ""}
          </span>
          <span className="text-[10px] text-muted-foreground truncate min-w-0">{cmd.description}</span>
        </button>
      ))}
    </div>
  );
}
