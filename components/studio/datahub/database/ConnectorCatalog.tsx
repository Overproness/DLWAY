"use client";

// The connector catalog from design artboard 15b ("catalog grid"): the nine supported engines
// as clickable cards, replacing the plain <select> that used to pick the new-connection engine.
// Purely a nicer engine picker — clicking a card does exactly what the <select>'s onChange did
// (reset the form to that engine's defaults, keeping the typed name). "Request a connector" is
// the design's own static footer item; kept, non-functional, matching the mockup.

import type { DatabaseEngine } from "@/lib/database/types";
import { ENGINE_ORDER, engineAvailable, engineMeta, WEBSITE_ONLY } from "./engineMeta";

export function ConnectorCatalog({
  selected,
  onSelect,
}: {
  selected: DatabaseEngine;
  onSelect: (engine: DatabaseEngine) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-2 gap-1.5">
        {ENGINE_ORDER.map((engine) => {
          const m = engineMeta(engine);
          const active = engine === selected;
          const available = engineAvailable(engine);
          return (
            <button
              key={engine}
              type="button"
              disabled={!available}
              onClick={() => onSelect(engine)}
              className={`flex items-start gap-2 rounded-md border p-2 text-left disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:bg-transparent ${
                active ? "border-primary/50 bg-primary/5" : "border-studio-border hover:bg-muted/40"
              }`}
            >
              <span className={`grid h-6 w-6 shrink-0 place-items-center rounded font-mono text-[9px] font-bold ${m.badgeClass}`}>
                {m.short}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-[11px] font-semibold">{m.label}</span>
                <span className="truncate font-mono text-[9px] text-muted-foreground">{available ? m.desc : WEBSITE_ONLY}</span>
              </span>
            </button>
          );
        })}
      </div>
      <span className="px-1 font-mono text-[9.5px] text-muted-foreground/70">
        Need something else? Request a connector.
      </span>
    </div>
  );
}
