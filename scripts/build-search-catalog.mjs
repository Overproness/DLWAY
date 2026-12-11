// Keep runtime search independent of transform engines, renderers and model runtimes.
import { build } from "esbuild";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const root = process.cwd();
const directory = await mkdtemp(join(root, ".search-catalog-"));
try {
  const outfile = join(directory, "catalog.mjs");
  await build({
    stdin: { contents: `
      import "./lib/ml/preprocessing/transforms/index";
      import { getTransformsForSurface, dataHubLabel } from "./lib/ml/preprocessing/surfaces";
      import { presentationFor } from "./lib/ml/preprocessing/nodePresentation";
      import { LAYER_REGISTRY } from "./components/studio/builder/layerRegistry";
      import { TEMPLATES } from "./components/studio/builder/templates";
      import { CHART_REGISTRY } from "./components/studio/chart-registry";
      import { STEP_PALETTE } from "./lib/pipelines/operations/stepPalette";
      export default [
        ...["prepflow", "dataHub"].flatMap(surface => getTransformsForSurface(surface).map(t => ({id:t.id, title: surface === "dataHub" ? dataHubLabel(t) : presentationFor(t).name, description:surface === "dataHub" ? t.description : presentationFor(t).purpose, fields:[t.name,t.description,...(surface === "dataHub" ? [] : [presentationFor(t).plain])], group:t.category, module:surface === "dataHub" ? "transform" : "prepflow"}))),
        ...LAYER_REGISTRY.map(t => ({id:t.type,title:t.label,description:t.description,group:t.category,module:"model"})),
        ...TEMPLATES.map(t => ({id:"template:"+t.name,title:t.name,description:t.description,group:t.category,module:"model"})),
        ...CHART_REGISTRY.filter(t => !t.comingSoon).map(t => ({id:t.key,title:t.label,description:t.description,group:t.category,module:"dashboard"})),
        ...STEP_PALETTE.map(t => ({id:t.operationId,title:t.label,description:t.detail,group:"Operations",module:"pipelines"}))
      ].map(item => ({...item, fields:item.fields ?? []}));`, resolveDir: root, sourcefile: "search-catalog-entry.ts", loader: "ts" },
    bundle: true, platform: "node", format: "esm", target: "node22", outfile,
    alias: { "@": root }, packages: "external", logLevel: "silent",
  });
  const catalog = (await import(pathToFileURL(outfile).href)).default;
  if (catalog.some(item => !item.id || !item.title)) throw new Error("Search catalog contains an unnamed tool");
  const content = JSON.stringify(catalog, null, 2) + "\n";
  const target = resolve(root, "lib/search/tool-catalog.json");
  if (process.argv.includes("--check")) {
    if (await readFile(target, "utf8") !== content) throw new Error("Run node scripts/build-search-catalog.mjs to update the search catalog");
  } else await writeFile(target, content);
  const sections = {
    appearance: ["ThemeCard", "ExplorerAppearanceCard"], editor: ["EditorSettingsCard", "AIAssistantQuickSettingsCard"],
    shortcuts: ["KeyboardShortcutsCard"], data: ["DataAnalysisCard", "PipelinesCard"], research: ["ResearchOcrCard", "ResearchImagesCard", "ResearchServerCard"], notifications: ["NotificationsCard"],
    compute: ["RemoteComputeCard"], git: ["SourceControlSettingsCard"], privacy: ["PrivacyCard"], copilot: ["CopilotProviderCard"],
    ai: ["AiSwitchesCard"], "studio-agent": ["GlobalAgentCard"], "ai-industry": ["IndustryAiCard"],
    agent: ["AgentModeCard", "HooksCard"], costs: ["CostControlsCard"], mcp: ["McpServersCard"],
    profile: ["AccountSections"], security: [], connections: ["ProviderConnectionList"],
  };
  const settings = [];
  const sectionInfo = new Map();
  const settingsView = ts.createSourceFile("SettingsView.tsx", await readFile(resolve(root, "components/studio/settings/SettingsView.tsx"), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const collectSections = node => {
    if (ts.isObjectLiteralExpression(node)) {
      const fields = Object.fromEntries(node.properties.filter(ts.isPropertyAssignment).filter(property => ts.isStringLiteral(property.initializer)).map(property => [property.name.getText(settingsView), property.initializer.text]));
      if (fields.id && fields.label && fields.summary) sectionInfo.set(fields.id, fields);
    }
    ts.forEachChild(node, collectSections);
  };
  collectSections(settingsView);
  for (const [section, cards] of Object.entries(sections)) {
    settings.push({ section, title: sectionInfo.get(section)?.label ?? section, description: sectionInfo.get(section)?.summary ?? "", anchor: "settings-section" });
    for (const card of cards) {
      const from = settings.length;
      const descriptions = [];
      const source = ts.createSourceFile(card, await readFile(resolve(root, `components/studio/settings/${card}.tsx`), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const visit = node => {
        if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "p") descriptions.push(node.children.filter(ts.isJsxText).map(text => text.text).join(" ").replace(/\s+/g, " ").trim());
        if (ts.isJsxElement(node) && ["span", "label", "Label", "h3", "h4"].includes(node.openingElement.tagName.getText(source))) {
          const title = node.children.filter(ts.isJsxText).map(text => text.text).join(" ").replace(/\s+/g, " ").replace(/\(\s*%?\s*\)/g, "").trim();
          if (title.length >= 3 && title.length <= 90) settings.push({ section, title, anchor: `search-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}` });
        }
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          for (const attribute of node.attributes.properties) {
            if (ts.isJsxAttribute(attribute) && ["label", "aria-label"].includes(attribute.name.getText(source)) && attribute.initializer && ts.isStringLiteral(attribute.initializer)) {
              const title = attribute.initializer.text.trim();
              if (title.length >= 3 && title.length <= 90) settings.push({ section, title, anchor: `search-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}` });
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      for (let i = from; i < settings.length; i++) settings[i].description = descriptions.join(" ").slice(0, 1000);
    }
  }
  const settingsContent = JSON.stringify([...new Map(settings.map(item => [`${item.section}:${item.anchor}`, { ...item, description: item.description ?? "" }])).values()], null, 2) + "\n";
  const settingsTarget = resolve(root, "lib/search/settings-catalog.json");
  if (process.argv.includes("--check")) {
    if (await readFile(settingsTarget, "utf8") !== settingsContent) throw new Error("Settings search catalog is stale");
  } else await writeFile(settingsTarget, settingsContent);
  console.log(`Search catalog: ${catalog.length} tools`);
} finally { await rm(directory, { recursive: true, force: true }); }
