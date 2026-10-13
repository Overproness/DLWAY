"use client";
// The classical models of the open project, which Deployment does not list, and why. They are neither hidden nor refused silently: a package runs a TensorFlow.js network
// or a Hugging Face model in the browser, and a classical model is a different kind of file.

import { useEffect, useMemo, useState } from "react";
import { subscribeProject } from "@/lib/project-store";
import { classicalDeploymentRefusal, listClassicalModelAssets } from "@/lib/ml/classical/register";

export function ClassicalModelsNote({ projectId }: { projectId: string | null }) {
  const [tick, setTick] = useState(0);
  useEffect(() => subscribeProject(() => setTick((t) => t + 1)), []);
  const models = useMemo(() => {
    void tick;
    return projectId ? listClassicalModelAssets(projectId) : [];
  }, [projectId, tick]);
  if (models.length === 0) return null;
  return (
    <div className="rounded-md border border-dashed border-studio-border p-3 text-xs text-muted-foreground" data-testid="classical-models-note">
      <p className="font-medium text-foreground">
        {models.length === 1 ? "1 classical model is not listed here" : `${models.length} classical models are not listed here`}
      </p>
      <p className="mt-1">{classicalDeploymentRefusal(models.length === 1 ? models[0].name : "A classical model", models.length === 1 ? models[0].metadata?.algorithm : undefined)}</p>
      {models.length > 1 && (
        <ul className="mt-1 list-disc pl-4">
          {models.slice(0, 8).map((m) => (
            <li key={m.id}>
              {m.name} · {String(m.metadata?.algorithm ?? "classical").replace(/_/g, " ")}
            </li>
          ))}
          {models.length > 8 && <li>and {models.length - 8} more</li>}
        </ul>
      )}
    </div>
  );
}
