import { FEEDBACK_MODULES } from "@/lib/feedback";

/** A module id as the team reads it. */
export function moduleLabel(id: string): string {
  return FEEDBACK_MODULES.find((m) => m.id === id)?.label.replace(/ \(.*\)$/, "") ?? id;
}

const EVENT_LABELS: Record<string, string> = {
  project_created: "Projects created",
  dataset_added: "Datasets added",
  flow_saved: "PrepFlow flows saved",
  model_trained: "Models trained",
  pipeline_run: "Pipeline runs",
  deployment_published: "Deployments published",
  copilot_message: "Copilot messages",
  device_connected: "Devices connected",
};

export const eventLabel = (id: string): string => EVENT_LABELS[id] ?? id;
