"use client";

import type { ReactNode } from "react";
import { getDataHubRibbon, type DataHubGroup } from "@/lib/ml/preprocessing/surfaces";
import { defaultParams } from "@/lib/ml/preprocessing/registry";

// Artboard 11a's ribbon: mono group labels, plain-text transform buttons, hairline dividers, and a
// right-hand slot (the window puts "✨ Suggest cleanup" there). Only the wrangling groups
// getDataHubRibbon() allows on this surface appear — the design's "ml" group (impute/encode/scale
// with fit-on-train) belongs to PrepFlow, not DataHub.

const GROUP_LABEL: Record<DataHubGroup, string> = {
  reduce: "reduce",
  combine: "combine",
  column: "column",
  row: "row",
  quality: "quality",
};

export function TransformRibbon({ onAddStep, right }: { onAddStep: (transformId: string, params: Record<string, unknown>) => void; right?: ReactNode }) {
  const groups = getDataHubRibbon();
  const nonEmptyGroups = (Object.keys(groups) as DataHubGroup[]).filter((g) => groups[g].length > 0);

  return (
    <div className="flex shrink-0 items-center gap-[18px] border-b border-border/70 bg-foreground/[0.02] px-4 py-2">
      <div className="flex min-w-0 flex-1 items-center gap-[18px] overflow-x-auto">
        {nonEmptyGroups.map((group, i) => (
          <div key={group} className="flex shrink-0 items-center gap-[18px]">
            {i > 0 && <span className="h-4 w-px bg-border" />}
            <span className="flex items-center gap-2">
              <span className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-muted-foreground/70">{GROUP_LABEL[group]}</span>
              {groups[group].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onAddStep(t.id, defaultParams(t.id))}
                  title={t.description}
                  className="whitespace-nowrap text-xs text-foreground/85 transition-colors hover:text-primary"
                >
                  {t.name}
                </button>
              ))}
            </span>
          </div>
        ))}
      </div>
      {right}
    </div>
  );
}
