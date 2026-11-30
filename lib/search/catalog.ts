import { VIEW_TITLES } from "@/lib/studio/views";
import { canViewAiSettingsSection, type AiSettingsIdentity } from "@/lib/ai/settings-access";
import tools from "./tool-catalog.json";
import settings from "./settings-catalog.json";
import { toolAliases } from "./aliases";
import { appToolDocuments } from "./appTools";
import { indexDocument, rankDocuments } from "./matching";
import type { SearchDocument, SearchFilter, SearchModule } from "./types";

const aliases: Partial<Record<SearchModule, string[]>> = {
  code: ["code editor", "files", "explorer", "programming"],
  search: ["file search", "find in files", "search files", "project search", "replace text"],
  data: ["datasets", "import data", "data sources"],
  prepflow: ["ml preprocessing", "machine learning preprocessing", "prepare model inputs", "imputation", "fill missing values", "image preprocessing", "audio preprocessing", "rapidminer"],
  model: ["layers", "neural network", "training", "model architecture"],
  experiments: ["runs", "experiment tracker", "compare runs", "seeds", "leaderboard"],
  dashboard: ["charts", "visualization", "visualisation", "reports"],
  finetune: ["fine tuning", "lora", "adapters"],
};

/** All entries originate in application code. This module never reads project/workspace state. */
export const featureDocuments: readonly SearchDocument[] = [
  { id: "feature:studio-agent", module: "copilot", kind: "tool", title: "Studio Agent", description: "Ask AI to create reports, dashboards, models and approved workflows across Studio.", aliases: ["ask ai", "global ai", "global agent", "create q1 report", "automate analysis", "ai workflow"], destination: { view: "code", action: "studio-agent" } },
  { id: "setting:global-ai-switches", module: "settings", kind: "setting", title: "Global AI controls", description: "Enable or disable All AI, Studio Agent, Copilot, Research, inline completions and local assistants.", aliases: ["disable ai", "enable ai", "all ai", "disable copilot", "disable research", "disable studio agent", "ai settings", "turn off ai", "ai switches"], destination: { view: "settings", section: "ai", anchor: "ai-switches" } },
  { id: "setting:global-ai-execution", module: "settings", kind: "setting", title: "Studio Agent limits and data sharing", description: "Shared usage and spending controls, task budgets, permitted modules, redacted samples, excluded columns, retention and project memory.", aliases: ["ai usage", "agent permissions", "ai budget", "ai history", "ai memory", "ai data sharing", "agent limits"], destination: { view: "settings", section: "studio-agent", anchor: "studio-agent-controls" } },
  ...Object.entries(VIEW_TITLES).map(([view, title]) => ({ id: `module:${view}`, module: view as SearchModule, kind: "module" as const, title: view === "search" ? "Search project files" : title, description: view === "search" ? "Find and replace project file contents in the code editor." : view === "prepflow" ? "Build ML preprocessing flows for tabular data, images, and audio." : `Open ${title}.`, aliases: aliases[view as SearchModule], destination: { view: view as SearchDocument["destination"]["view"] } })),
  { id: "module:transform", module: "transform", kind: "module", title: "Transform", description: "Open the dataset Transform window in Data Hub. Choose a dataset first if none is selected.", aliases: ["transform data", "transform window", "power query", "data transformation"], destination: { view: "data", surface: "transform" } },
  { id: "feature:add-column", module: "transform", kind: "tool", title: "Add column", description: "Create custom, conditional, index, or calculated columns in Data Hub’s Transform window.", aliases: ["add new column", "add a new column", "adding new column", "adding a new column", "create column", "create a column", "new column", "add a column"], destination: { view: "data", surface: "transform", section: "add-column" } },
  { id: "feature:imputation", module: "prepflow", kind: "tool", title: "Imputation", description: "Fill missing values with a statistic or constant in PrepFlow.", aliases: ["impute", "missing data", "fill missing values", "handle nulls"], destination: { view: "prepflow", toolId: "impute-statistic" } },
  ...tools.map(tool => ({ id: `tool:${tool.module}:${tool.id}`, module: tool.module as SearchModule, kind: "tool" as const, title: tool.title, description: tool.description, location: tool.group, fields: tool.fields, aliases: toolAliases(tool.id, tool.title), destination: { view: tool.module === "transform" ? "data" as const : tool.module as SearchDocument["destination"]["view"], surface: tool.module as SearchModule, toolId: tool.id } })),
  ...appToolDocuments(),
  ...settings.map(setting => ({ id: `setting:${setting.section}:${setting.anchor}`, module: "settings" as const, kind: "setting" as const, title: setting.title, description: setting.description, aliases: [setting.title.replace(/\s/g, "")], location: setting.section, destination: { view: "settings" as const, section: setting.section, anchor: setting.anchor } })),
];

const index = featureDocuments.map(indexDocument);
export function searchFeatures(query: string, filter: SearchFilter = "all", policy: AiSettingsIdentity | null = null) {
  const visible = (document: SearchDocument) => canViewAiSettingsSection(document.destination.section, policy);
  if (query.trim()) return rankDocuments(index.filter(entry => visible(entry.document)), query, filter);
  return featureDocuments.filter(document => visible(document) && (filter === "all" || document.kind === ({ modules: "module", tools: "tool", settings: "setting" } as const)[filter]))
    .map(document => ({ document, destination: document.destination, tier: 0, score: 0 }));
}
