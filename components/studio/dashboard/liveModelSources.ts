// The model results as dashboard data sources (lib/ml/modelTables.ts), kept current: they are rebuilt whenever the project's records change, so
// a dashboard drawn from them updates as soon as a model is scored.
import { useEffect, useMemo, useState } from "react";
import type { DataSource } from "@/lib/dataHub/types";
import { getActiveProjectId, getAssetsByType, subscribeProject } from "@/lib/project-store";
import { liveModelSources } from "@/lib/ml/modelTables";

/** The live model tables of the open project; none until a model has been scored. */
export function useLiveModelSources(): DataSource[] {
  const [tick, setTick] = useState(0);
  useEffect(() => subscribeProject(() => setTick((t) => t + 1)), []);
  return useMemo(() => {
    void tick;
    const projectId = getActiveProjectId();
    if (!projectId) return [];
    return liveModelSources(getAssetsByType("evaluationRun", projectId), getAssetsByType("modelArtifact", projectId), getAssetsByType("explanation", projectId));
  }, [tick]);
}
