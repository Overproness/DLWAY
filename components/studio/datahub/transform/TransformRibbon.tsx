"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  ArrowUpDown,
  ArrowUpToLine,
  CaseSensitive,
  ChevronDown,
  ChevronUp,
  Columns3,
  Combine,
  CopyMinus,
  Eraser,
  Filter,
  FunctionSquare,
  Fingerprint,
  Hash,
  Merge,
  Paintbrush,
  PencilLine,
  Layers,
  Regex,
  Replace,
  Ruler,
  Scissors,
  ShieldCheck,
  Sigma,
  Space,
  SpellCheck,
  Table2,
  TableProperties,
  Trash2,
  Type,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { dataHubLabel, getDataHubRibbon } from "@/lib/ml/preprocessing/surfaces";
import { defaultParams } from "@/lib/ml/preprocessing/registry";
import type { Transform } from "@/lib/ml/preprocessing/types";
import { resolveRibbon } from "@/lib/dataHub/transform/ribbonLayout";
import { cn } from "@/lib/utils";

// Artboard 11a's ribbon, laid out the way Power Query's editor is: tabs along the top, and under the
// open tab its commands as large icon buttons in captioned groups. The right-hand slot (the window
// puts "✨ Suggest cleanup" there) sits on the tab row. Which command lives on which tab is
// lib/dataHub/transform/ribbonLayout.ts. Only the wrangling transforms getDataHubRibbon() allows on
// this surface appear — the design's "ml" group (impute/encode/scale with fit-on-train) belongs to
// PrepFlow, not DataHub.

const ICONS: Record<string, LucideIcon> = {
  "column-select": Columns3,
  "reorder-columns": ArrowLeftRight,
  "rename-column": PencilLine,
  "cast-type": Type,
  "filter-rows": Filter,
  "sort-rows": ArrowUpDown,
  "deduplicate-rows": CopyMinus,
  "drop-missing-rows": Eraser,
  "drop-empty-records": Trash2,
  "aggregate-group-by": Sigma,
  join: Merge,
  union: Layers,
  "split-column": Scissors,
  "merge-columns": Combine,
  "format-column": Paintbrush,
  "trim-whitespace": Space,
  "normalize-case": CaseSensitive,
  "sanitize-column-names": SpellCheck,
  "derive-column": FunctionSquare,
  "hash-column": Hash,
  "standardize-values": Replace,
  "regex-extract": Regex,
  "drop-constant-columns": Columns3,
  "promote-header": ArrowUpToLine,
  melt: TableProperties,
  pivot: Table2,
  "assert-not-null": ShieldCheck,
  "assert-range": Ruler,
  "assert-unique": Fingerprint,
};

export function TransformRibbon({ onAddStep, right }: { onAddStep: (transformId: string, params: Record<string, unknown>) => void; right?: ReactNode }) {
  const tabs = useMemo(() => resolveRibbon<Transform>(Object.values(getDataHubRibbon()).flat()), []);
  const [activeTab, setActiveTab] = useState(tabs[0]?.id ?? "home");
  const [collapsed, setCollapsed] = useState(false);
  const current = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];

  return (
    <div className="shrink-0 border-b border-border/70 bg-foreground/[0.02]">
      <div className="flex items-center gap-1 px-3 pt-1.5" role="tablist" aria-label="Transform commands">
        {tabs.map((tab) => {
          const selected = tab.id === current?.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => {
                // Choosing the open tab again folds the ribbon away, as in Office; any other tab opens it.
                setCollapsed(selected && !collapsed);
                setActiveTab(tab.id);
              }}
              className={cn(
                "relative rounded-t-md px-3 py-1.5 text-xs font-medium transition-colors",
                selected ? "text-primary" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
              {selected && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />}
            </button>
          );
        })}
        <span className="flex-1" />
        {right}
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? "Expand the ribbon" : "Collapse the ribbon"}
          title={collapsed ? "Expand the ribbon" : "Collapse the ribbon"}
          className="ml-1 grid h-6 w-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
        >
          {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
        </button>
      </div>

      {!collapsed && current && (
        <div role="tabpanel" className="flex items-stretch gap-0 overflow-x-auto border-t border-border/70 bg-background/40 px-2 py-1.5">
          {current.groups.map((group, i) => (
            <div key={group.caption} className={cn("flex shrink-0 flex-col items-center px-1.5", i > 0 && "border-l border-border/70")}>
              <div className="flex flex-1 items-start gap-0.5">
                {group.items.map((t) => {
                  const Icon = ICONS[t.id] ?? Wrench;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onAddStep(t.id, defaultParams(t.id))}
                      title={t.description ? `${t.name} — ${t.description}` : t.name}
                      className="group flex w-[68px] flex-col items-center gap-1 rounded-md px-1 py-1.5 text-foreground/85 transition-colors hover:bg-primary/10 hover:text-primary"
                    >
                      <Icon className="h-[18px] w-[18px] text-muted-foreground transition-colors group-hover:text-primary" strokeWidth={1.75} />
                      <span className="line-clamp-2 min-h-[2.1em] text-center text-[11px] leading-[1.05rem]">{dataHubLabel(t)}</span>
                    </button>
                  );
                })}
              </div>
              <span className="mt-0.5 whitespace-nowrap font-mono text-[9.5px] uppercase tracking-[0.1em] text-muted-foreground/70">{group.caption}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
