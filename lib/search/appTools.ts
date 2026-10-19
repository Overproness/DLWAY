import type { SearchDocument } from "./types";

const tools = [
  ["deploy", "inputs", "Model inputs and outputs", "Review a deployment's input fields, labels, and output signature."],
  ["deploy", "app", "Design prediction app", "Configure the page and controls around a deployed model."],
  ["deploy", "targets", "Deployment formats", "Review available web, Python, API, notebook, and offline package formats."],
  ["deploy", "checks", "Deployment checks", "Review compatibility and readiness before building a deployment."],
  ["deploy", "publish", "Publish deployment", "Open publishing settings and destinations. Publishing needs a separate action."],
  ["finetune", "continue", "Continue training", "Configure further training of a project model on new data."],
  ["finetune", "head", "Train a head on an encoder", "Configure a small model on a pretrained encoder's vectors."],
  ["finetune", "lora", "LoRA adapters", "Review low rank adaptation and kernel fine-tuning settings."],
  ["finetune", "export-script", "Export fine-tuning script", "Review settings for a training script to run on another machine."],
  ["research", "Sources", "Research sources", "Review papers, extracted evidence, and research sessions."],
  ["research", "Review", "Review a specification", "Inspect a paper's extracted specification and supporting evidence."],
  ["research", "Configuration", "Research configuration", "Review experiment parameters and reproduction settings."],
  ["research", "Results", "Research results and figures", "Inspect measured runs and their published figures."],
] as const;

export function appToolDocuments(): SearchDocument[] {
  return tools.map(([view, section, title, description]) => ({ id: `tool:${view}:${section}`, module: view, kind: "tool", title, description, aliases: [section], destination: { view } }));
}
