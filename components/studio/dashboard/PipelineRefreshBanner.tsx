"use client";

import { useEffect, useState } from "react";
import { Waypoints } from "lucide-react";
import { loadDashboardDocument } from "@/lib/dashboard-store";
import { getActiveProjectId, getProjectAssets, subscribeProject, type ProjectAsset } from "@/lib/project-store";
import { dashboardLayoutHash } from "@/lib/pipelines/report/dashboardBindings";

interface Binding {
  datasetName?: string;
  versionNumber?: number;
  rows?: number;
}

function latestSnapshot(projectId: string): ProjectAsset | undefined {
  return getProjectAssets(projectId)
    .filter((a) => a.type === "reportSnapshot")
    .sort((a, b) => (b.metadata.generatedAt as number ?? b.updatedAt) - (a.metadata.generatedAt as number ?? a.updatedAt))[0];
}

/** One line above the dashboard when a pipeline has refreshed it: when, from which dataset version,
 *  and whether the layout has been edited since. Renders nothing for a dashboard no pipeline has touched. */
export function PipelineRefreshBanner() {
  const [snapshot, setSnapshot] = useState<ProjectAsset | undefined>(undefined);
  const [layoutMoved, setLayoutMoved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      const projectId = getActiveProjectId();
      const latest = projectId ? latestSnapshot(projectId) : undefined;
      let moved = false;
      if (projectId && latest) {
        const doc = loadDashboardDocument(projectId);
        moved = !!doc && (await dashboardLayoutHash(doc)) !== latest.metadata.layoutHash;
      }
      if (!cancelled) {
        setSnapshot(latest);
        setLayoutMoved(moved);
      }
    };
    void refresh();
    const unsubscribe = subscribeProject(() => void refresh());
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  if (!snapshot) return null;
  const binding = (snapshot.metadata.bindings as Binding[] | undefined)?.[0];
  const when = typeof snapshot.metadata.generatedAt === "number" ? new Date(snapshot.metadata.generatedAt).toLocaleString() : "";
  const fields = (snapshot.metadata.fieldCheck as { checked?: number } | undefined)?.checked;

  return (
    <div className="flex flex-shrink-0 flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-studio-border bg-studio-panel px-3 py-1 text-[11px] text-muted-foreground" data-testid="pipeline-refresh-banner">
      <Waypoints className="h-3 w-3 shrink-0" />
      <span>
        Refreshed by a pipeline{when ? ` on ${when}` : ""} from <span className="text-foreground">{binding?.datasetName ?? "a dataset"}</span>
        {binding?.versionNumber ? ` v${binding.versionNumber}` : ""}
        {typeof binding?.rows === "number" ? ` · ${binding.rows.toLocaleString()} rows` : ""}
        {typeof fields === "number" ? ` · ${fields} field${fields === 1 ? "" : "s"} checked` : ""}
      </span>
      {snapshot.metadata.pinnedDashboard === true && <span>· pinned to that version</span>}
      {layoutMoved && <span className="font-medium text-hub-warn">The layout has been edited since this refresh.</span>}
    </div>
  );
}
