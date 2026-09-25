"use client";
import { memo, useEffect, useState } from "react";
import { PipelinesLibrary } from "@/components/studio/pipelines/library/PipelinesLibrary";
import { PipelineEditor } from "@/components/studio/pipelines/editor/PipelineEditor";
import { recoverInterruptedRunsSafely } from "@/lib/pipelines/runtime/recovery";

interface PipelinesViewProps {
  projectId: string | null;
}

type Screen = { kind: "library" } | { kind: "editor"; definitionId?: string };

// Projects whose interrupted runs were already settled in this page session — a run can only be cut
// off by a reload, so once per session is enough.
const settledProjects = new Set<string>();

function PipelinesScreens({ projectId }: { projectId: string }) {
  const [screen, setScreen] = useState<Screen>({ kind: "library" });
  // A run the tab was closed on stays "running" in storage until something settles it; do that
  // before the library reads run statuses, so it never shows a run that no longer exists as live.
  const [settled, setSettled] = useState(() => settledProjects.has(projectId));
  useEffect(() => {
    if (settled) return;
    let cancelled = false;
    void recoverInterruptedRunsSafely(projectId)
      .then((ran) => {
        if (ran) settledProjects.add(projectId);
      })
      .catch((err) => console.warn("Could not settle interrupted pipeline runs:", err))
      .finally(() => {
        if (!cancelled) setSettled(true);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, settled]);

  if (!settled) return <div className="flex h-full flex-1 items-center justify-center text-xs text-muted-foreground">Loading pipelines…</div>;
  if (screen.kind === "editor") {
    return <PipelineEditor projectId={projectId} definitionId={screen.definitionId} onExit={() => setScreen({ kind: "library" })} />;
  }
  return <PipelinesLibrary projectId={projectId} onOpen={(definitionId) => setScreen({ kind: "editor", definitionId })} />;
}

/** Thin top-level entry point switching between the library and editor screens — mirrors
 *  DataHub.tsx's own role as a stateful top-level screen-switcher for its module. Keyed by project
 *  so an open editor never carries one project's graph into another. */
export const PipelinesView = memo(function PipelinesView({ projectId }: PipelinesViewProps) {
  if (!projectId) {
    return <div className="flex h-full flex-1 items-center justify-center text-xs text-muted-foreground">Open a project to use Pipelines.</div>;
  }
  return <PipelinesScreens key={projectId} projectId={projectId} />;
});
