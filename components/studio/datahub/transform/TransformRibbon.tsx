"use client";

import { getDataHubRibbon, type DataHubGroup } from "@/lib/ml/preprocessing/surfaces";
import { defaultParams } from "@/lib/ml/preprocessing/registry";

// Follows artboard 11a's ribbon layout (grouped pills, uppercase group label, vertical dividers)
// but only the groups the locked "simple wrangling only" decision actually allows onto this
// surface — getDataHubRibbon() already excludes the ML group entirely, so there's nothing to
// filter out here; every group it returns belongs on this ribbon.

const GROUP_LABEL: Record<DataHubGroup, string> = {
  column: "column",
  row: "row",
  reduce: "reduce",
  combine: "combine",
  quality: "quality",
};

export function TransformRibbon({ onAddStep }: { onAddStep: (transformId: string, params: Record<string, unknown>) => void }) {
  const groups = getDataHubRibbon();
  const nonEmptyGroups = (Object.keys(groups) as DataHubGroup[]).filter((g) => groups[g].length > 0);

  return (
    <div className="flex items-center gap-4 overflow-x-auto border-b border-studio-border bg-muted/10 px-4 py-2">
      {nonEmptyGroups.map((group, i) => (
        <div key={group} className="flex shrink-0 items-center gap-3">
          {i > 0 && <div className="h-4 w-px bg-studio-border" />}
          <span className="font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground">
            {GROUP_LABEL[group]}
          </span>
          {groups[group].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onAddStep(t.id, defaultParams(t.id))}
              className="whitespace-nowrap text-xs text-foreground/90 hover:text-primary"
              title={t.description}
            >
              {t.name}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
