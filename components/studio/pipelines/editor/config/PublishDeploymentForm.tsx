"use client";

// The settings of the step that publishes a deployment: which deployment, and where. What the page looks like, how the model runs and where it is live are kept on the deployment itself
// (Deployment → Publish), which is why the step only names it.

import { useId, useMemo } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { hubSelectClass } from "@/components/studio/datahub/ui/hub";
import { DESTINATION_WORDS, type PublishAdapterConfig } from "@/lib/pipelines/adapters/publishAdapter";
import { listDeployments } from "@/lib/deploy/records";
import { PUBLISH_DESTINATIONS } from "@/lib/pipelines/schemas";

const FieldLabel = ({ children, htmlFor }: { children: string; htmlFor?: string }) => (
  <Label htmlFor={htmlFor} className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
    {children}
  </Label>
);

const APPS = [
  { id: "gradio", label: "Gradio app (a Gradio Space)" },
  { id: "streamlit", label: "Streamlit app (a Docker Space)" },
  { id: "api", label: "REST API (a Docker Space)" },
] as const;

export function PublishDeploymentForm({ config, modelConnected, decisionConnected, update }: { config: PublishAdapterConfig; modelConnected: boolean; decisionConnected: boolean; update: (config: PublishAdapterConfig) => void }) {
  const id = useId();
  // Only deployments of a model that was trained here: the others are published from the Deployment section.
  const deployments = useMemo(() => listDeployments(config.projectId).filter((d) => !d.hub && !d.onnx), [config.projectId]);
  const chosen = deployments.find((d) => d.asset.id === config.deploymentId);
  const live = chosen?.publications[config.destination];

  return (
    <>
      <p className="text-xs text-muted-foreground">
        Sends a deployment&rsquo;s newest build to the place it is live, so a retrain can keep a page, a Space or a repository up to date. It builds from what you set on the deployment and runs the same checks; if one fails, nothing is sent and
        what is live stays as it is.
      </p>

      <div className="space-y-1">
        <FieldLabel htmlFor={`${id}-deployment`}>Deployment</FieldLabel>
        <select id={`${id}-deployment`} className={hubSelectClass} value={config.deploymentId} onChange={(e) => update({ ...config, deploymentId: e.target.value })}>
          <option value="">Choose one…</option>
          {deployments.map((d) => (
            <option key={d.asset.id} value={d.asset.id}>
              {d.name}
            </option>
          ))}
        </select>
        {deployments.length === 0 && <p className="text-[11px] text-muted-foreground">There is no deployment of a model you trained yet. Open Deployment and press Deploy beside a model first.</p>}
      </div>

      <div className="space-y-1">
        <FieldLabel htmlFor={`${id}-destination`}>Send it to</FieldLabel>
        <select id={`${id}-destination`} className={hubSelectClass} value={config.destination} onChange={(e) => update({ ...config, destination: e.target.value as PublishAdapterConfig["destination"] })}>
          {PUBLISH_DESTINATIONS.map((destination) => (
            <option key={destination} value={destination}>
              {DESTINATION_WORDS[destination][0].toUpperCase() + DESTINATION_WORDS[destination].slice(1)}
            </option>
          ))}
        </select>
        {live && <p className="text-[11px] text-muted-foreground">It is live there now, at {live.url}. This replaces it.</p>}
      </div>

      {config.destination === "huggingface-app" && (
        <div className="space-y-1">
          <FieldLabel htmlFor={`${id}-app`}>Which app</FieldLabel>
          <select id={`${id}-app`} className={hubSelectClass} value={config.app ?? ""} onChange={(e) => update({ ...config, app: (e.target.value || undefined) as PublishAdapterConfig["app"] })}>
            <option value="">Choose one…</option>
            {APPS.map((app) => (
              <option key={app.id} value={app.id}>
                {app.label}
              </option>
            ))}
          </select>
          <p className="text-[10px] text-muted-foreground">Hugging Face needs a paid plan to create a Gradio or Docker Space.</p>
        </div>
      )}

      <div className="space-y-1">
        <FieldLabel htmlFor={`${id}-name`}>Name (optional)</FieldLabel>
        <Input id={`${id}-name`} value={config.name ?? ""} onChange={(e) => update({ ...config, name: e.target.value || undefined })} placeholder="as it is live now, or from the page's title" className="h-8 text-xs" />
      </div>

      <p className="text-[11px] text-muted-foreground">
        {modelConnected ? "The connected model replaces the deployment's, once it has been published." : "No model is connected, so the deployment's own model is built again and sent."}{" "}
        {decisionConnected ? "A quality gate is connected: nothing is sent unless it approved this model." : "Connect a Quality Gate's decision to send only models that pass it."}
      </p>
      <p className="text-[10px] text-muted-foreground">
        Hugging Face is reached with the connection kept in this browser. A token you pasted does not run out, so a scheduled run can use it; a sign-in lasts a few hours, and a run you started yourself asks you to sign in again. GitHub uses the token in
        Settings. This step is never retried by itself.
      </p>
    </>
  );
}
