// Copilot tools for the Deployment module: list and inspect a project's deployments, make one for a trained model, build and check it, and publish it. They use the same code the Deployment
// section does (lib/deploy/), so the Copilot can never do something the screen can't. What they deliberately can NOT do: sign in to anything, paste a token, or choose a place the person
// has not named. Publishing sends the build to another service, so it asks like running code does. The heavy modules (the runtime, TensorFlow.js) are imported when a tool runs.

import { z } from "zod";
import { getActiveProjectId, getAsset } from "@/lib/project-store";
import { errorResult, okResult, type ToolModule } from "./tool-module";

const NO_PROJECT = "No project is open, so there are no deployments to work with.";
const MAX_OUTPUT_CHARS = 30_000;

const json = (value: unknown): string => {
  const text = JSON.stringify(value, null, 2);
  return text.length <= MAX_OUTPUT_CHARS ? text : `${text.slice(0, MAX_OUTPUT_CHARS)}\n[…output truncated]`;
};

import type { Deployment, stateOf as StateOf } from "@/lib/deploy/records";

type Found = { ok: true; deployment: Deployment } | { ok: false; message: string };

/** A deployment by id, or by name when the name is unambiguous. */
async function findDeployment(projectId: string, reference: string): Promise<Found> {
  const { listDeployments } = await import("@/lib/deploy/records");
  const all = listDeployments(projectId);
  const byId = all.find((d) => d.asset.id === reference);
  if (byId) return { ok: true, deployment: byId };
  const wanted = reference.trim().toLowerCase();
  const byName = all.filter((d) => d.name.trim().toLowerCase() === wanted);
  if (byName.length === 1) return { ok: true, deployment: byName[0] };
  if (byName.length > 1) return { ok: false, message: `Several deployments are named "${reference}", use one of these ids: ${byName.map((d) => d.asset.id).join(", ")}.` };
  return { ok: false, message: `No deployment "${reference}" in this project. Known deployments: ${all.map((d) => d.name).join(", ") || "(none)"}.` };
}

const kindOf = (d: { hub?: unknown; onnx?: unknown }) => (d.hub ? "Hugging Face model" : d.onnx ? "ONNX file" : "trained model");

function summary(d: Deployment, stateOf: typeof StateOf) {
  return {
    id: d.asset.id,
    name: d.name,
    kind: kindOf(d),
    model: d.modelName,
    state: stateOf(d),
    runsOn: d.hub ? "transformers.js" : d.onnx ? "ONNX Runtime" : { browser: d.format.web === "onnx" ? "ONNX Runtime Web (once the export is shown to give TensorFlow.js's numbers)" : "TensorFlow.js", python: d.format.python === "keras" ? "Keras" : "ONNX Runtime where the model can be exported, else Keras", weights: d.format.weights },
    live: Object.values(d.publications).map((p) => ({ place: p.destination, url: p.url, publishedAt: new Date(p.publishedAt).toISOString(), ...(p.runsOn ? { pythonRunsOn: p.runsOn } : {}) })),
    lastBuild: d.releases[0] ? { at: new Date(d.releases[0].builtAt).toISOString(), checks: d.releases[0].checks.summary, passed: d.releases[0].checks.ok, kept: d.releases.length } : null,
  };
}

// ── deployments_list ──────────────────────────────────────────────────────────────────────────────

export const deploymentsListTool: ToolModule = {
  definition: {
    name: "deployments_list",
    description: "List the deployments in the open project: name, id, what kind of model, its state (draft, ready, published, checks failing), what runs it, where it is live, and how its last build's checks went.",
    input_schema: { type: "object", properties: {} },
  },
  async execute() {
    const projectId = getActiveProjectId();
    if (!projectId) return errorResult(NO_PROJECT);
    const { listDeployments, stateOf } = await import("@/lib/deploy/records");
    const all = listDeployments(projectId);
    if (all.length === 0) return okResult("No deployments in this project yet. A deployment is made from a trained model: deployments_create.");
    return okResult(json(all.map((d) => summary(d, stateOf))));
  },
};

// ── deployments_get ───────────────────────────────────────────────────────────────────────────────

const getSchema = z.object({ deployment: z.string().min(1) });

export const deploymentsGetTool: ToolModule = {
  definition: {
    name: "deployments_get",
    description:
      "Show one deployment: what its model takes and gives (as the deployment's page asks for it), anything that is not known yet, how the model runs, the page's title, the targets ticked, where it is live, its kept releases, and whether a newer model of the same design has been saved.",
    input_schema: { type: "object", properties: { deployment: { type: "string", description: "Deployment id or exact name." } }, required: ["deployment"] },
  },
  async execute(rawInput) {
    const parsed = getSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const projectId = getActiveProjectId();
    if (!projectId) return errorResult(NO_PROJECT);
    const found = await findDeployment(projectId, parsed.data.deployment);
    if (!found.ok) return errorResult(found.message);
    const { deployment: d } = found;
    const { stateOf } = await import("@/lib/deploy/records");
    const extra: Record<string, unknown> = {};
    if (!d.hub && !d.onnx && d.modelAssetId) {
      const { findNewerModel } = await import("@/lib/deploy/newerModel");
      const newer = findNewerModel(projectId, d.modelAssetId);
      if (newer) extra.newerModel = { name: newer.name, id: newer.assetId, savedAt: newer.savedAt, why: newer.why, metrics: newer.metrics };
      const { loadModelArtifact } = await import("@/lib/ml/modelArtifactStore");
      const hash = getAsset(d.modelAssetId, projectId)?.metadata?.hash;
      const artifact = typeof hash === "string" ? await loadModelArtifact(projectId, hash) : null;
      if (artifact) {
        const { resolveSignature } = await import("@/lib/deploy/signature/resolve");
        const { describeInput, describeOutput } = await import("@/lib/deploy/runtime/describe");
        const resolved = resolveSignature({ artifact, metadata: getAsset(d.modelAssetId, projectId)?.metadata, corrections: d.corrections });
        extra.takes = describeInput(resolved.signature.input);
        extra.gives = resolved.signature.outputs.map(describeOutput);
        extra.notKnownYet = resolved.findings.filter((f) => f.severity !== "info").map((f) => `${f.severity}: ${f.message}${f.fix ? ` ${f.fix}` : ""}`);
      }
    }
    return okResult(
      json({
        ...summary(d, stateOf),
        targets: d.targets,
        page: (d.app as { page?: { title?: string; tagline?: string } } | undefined)?.page ?? "the page made from the model, unchanged",
        corrections: Object.keys(d.corrections).length > 0 ? d.corrections : undefined,
        releases: d.releases.slice(0, 8).map((r) => ({ id: r.id, sentTo: r.destination, at: new Date(r.builtAt).toISOString(), checks: r.checks.summary, passed: r.checks.ok, url: r.url, kB: Math.round(r.totalBytes / 1024) })),
        ...extra,
      }),
    );
  },
};

// ── deployments_create ────────────────────────────────────────────────────────────────────────────

const createSchema = z.object({ model: z.string().min(1), name: z.string().trim().min(1).max(80).optional() });

export const deploymentsCreateTool: ToolModule = {
  definition: {
    name: "deployments_create",
    description:
      "Make a deployment for a trained model of the open project (or find the one it already has). It builds nothing and publishes nothing: the person opens it in Deployment, completes anything that is not known, and chooses where it goes.",
    input_schema: {
      type: "object",
      properties: { model: { type: "string", description: "The model's name or asset id, as saved in this browser." }, name: { type: "string", description: "What to call the deployment. Defaults to the model's name." } },
      required: ["model"],
    },
  },
  async execute(rawInput) {
    const parsed = createSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const projectId = getActiveProjectId();
    if (!projectId) return errorResult(NO_PROJECT);
    const { listBrowserModels, browserModelAssetId } = await import("@/lib/ml/browserModels");
    const models = listBrowserModels(projectId);
    const wanted = parsed.data.model.trim().toLowerCase();
    const matches = models.filter((m) => browserModelAssetId(m.path) === parsed.data.model || m.name.trim().toLowerCase() === wanted);
    if (matches.length === 0) return errorResult(`No model "${parsed.data.model}" is kept in this browser. Models: ${models.map((m) => m.name).join(", ") || "(none)"}.`);
    if (matches.length > 1) return errorResult(`Several models are named "${parsed.data.model}", use one of these ids: ${matches.map((m) => browserModelAssetId(m.path)).join(", ")}.`);
    const model = matches[0];
    const asset = getAsset(browserModelAssetId(model.path), projectId);
    const { isClassicalModelAsset, classicalDeploymentRefusal } = await import("@/lib/ml/classical/register");
    if (asset && isClassicalModelAsset(asset)) return errorResult(classicalDeploymentRefusal(asset.name, asset.metadata?.algorithm));
    const { ensureDeployment } = await import("@/lib/deploy/records");
    const deployment = ensureDeployment(projectId, { modelAssetId: browserModelAssetId(model.path), modelName: model.name, name: parsed.data.name });
    if (!deployment) return errorResult("The deployment could not be made.");
    return okResult(json({ id: deployment.asset.id, name: deployment.name, model: deployment.modelName, next: "Open Deployment to see what the model takes and gives, complete anything that is not known, and choose where it goes. deployments_check builds and checks it." }));
  },
};

// ── deployments_check ─────────────────────────────────────────────────────────────────────────────

/** The stored copy of a deployment's model, or why there is none. */
async function modelOf(projectId: string, deployment: { modelAssetId: string; name: string; hub?: unknown; onnx?: unknown }) {
  if (deployment.hub || deployment.onnx) return { ok: false as const, message: "This tool works on a model you trained. A model from Hugging Face or a file you brought in is built and published from the Deployment section." };
  const asset = deployment.modelAssetId ? getAsset(deployment.modelAssetId, projectId) : null;
  if (!asset) return { ok: false as const, message: "The deployment's model is no longer in this project." };
  const hash = asset.metadata?.hash;
  if (typeof hash !== "string") return { ok: false as const, message: `Model "${asset.name}" has no stored copy in this browser.` };
  const { loadModelArtifact } = await import("@/lib/ml/modelArtifactStore");
  const artifact = await loadModelArtifact(projectId, hash);
  if (!artifact) return { ok: false as const, message: `The stored copy of model "${asset.name}" is missing or damaged.` };
  return { ok: true as const, asset, hash, artifact };
}

export const deploymentsCheckTool: ToolModule = {
  definition: {
    name: "deployments_check",
    description:
      "Build a deployment's page the way the Deployment section does, from what is set on it, and run every check on it: what the model takes and gives is known, it loads, every output has the right form, the sample inputs give the answers the Studio got. Builds in memory and sends nothing anywhere. Reports each check and the size of the download.",
    input_schema: { type: "object", properties: { deployment: { type: "string", description: "Deployment id or exact name." } }, required: ["deployment"] },
  },
  async execute(rawInput) {
    const parsed = getSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const projectId = getActiveProjectId();
    if (!projectId) return errorResult(NO_PROJECT);
    const found = await findDeployment(projectId, parsed.data.deployment);
    if (!found.ok) return errorResult(found.message);
    const model = await modelOf(projectId, found.deployment);
    if (!model.ok) return errorResult(model.message);
    const { buildDeployable } = await import("@/lib/deploy/buildDeployment");
    const built = await buildDeployable({ projectId, deployment: found.deployment, modelAssetId: model.asset.id, artifact: model.artifact });
    if (!built.ok) return errorResult(`${built.reason}${built.report ? `\n${json(built.report.results.map((r) => ({ check: r.label, status: r.status, message: r.message })))}` : ""}`);
    const bytes = built.bundle.files.reduce((sum, f) => sum + f.bytes.length, 0);
    return okResult(
      json({
        deployment: found.deployment.name,
        passed: built.report.ok,
        summary: built.report.summary,
        checks: built.report.results.map((r) => ({ check: r.label, status: r.status, message: r.message })),
        runsOn: built.bundle.manifest.runtime.backend === "onnx" ? "ONNX Runtime Web" : "TensorFlow.js",
        pythonAppsRunOn: built.variants.python ? "ONNX Runtime" : "Keras",
        buildKB: Math.round(bytes / 1024),
        notes: built.notes.length > 0 ? built.notes : undefined,
      }),
    );
  },
};

// ── deployments_publish ───────────────────────────────────────────────────────────────────────────

const PLACES = ["huggingface-space", "huggingface-model", "huggingface-app", "github-pages", "github-repo", "project-folder"] as const;
const publishSchema = z.object({ deployment: z.string().min(1), destination: z.enum(PLACES), app: z.enum(["gradio", "streamlit", "api"]).optional(), name: z.string().trim().min(1).max(80).optional() });

export const deploymentsPublishTool: ToolModule = {
  definition: {
    name: "deployments_publish",
    description:
      "Build a deployment, run every check, and send it to a place: a Hugging Face static Space, a Hugging Face model repository, a Hugging Face Space that runs Python (needs `app`, and a paid Hugging Face plan), GitHub Pages, a GitHub repository for Streamlit, or the project's folder. It uses the connection kept in this browser (it cannot sign in or paste a token: if there is none it says so). A failing check publishes nothing, and what is live stays as it was. Only use it when the person asked to publish, and to the place they named.",
    input_schema: {
      type: "object",
      properties: {
        deployment: { type: "string", description: "Deployment id or exact name." },
        destination: { type: "string", enum: [...PLACES], description: "Where to send it." },
        app: { type: "string", enum: ["gradio", "streamlit", "api"], description: "For huggingface-app: which Python app." },
        name: { type: "string", description: "The Space's or repository's name. Defaults to the one it is already published as." },
      },
      required: ["deployment", "destination"],
    },
  },
  async execute(rawInput) {
    const parsed = publishSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const projectId = getActiveProjectId();
    if (!projectId) return errorResult(NO_PROJECT);
    const found = await findDeployment(projectId, parsed.data.deployment);
    if (!found.ok) return errorResult(found.message);
    const model = await modelOf(projectId, found.deployment);
    if (!model.ok) return errorResult(model.message);
    const { publishDeployment, DESTINATION_WORDS } = await import("@/lib/deploy/publishDeployment");
    const published = await publishDeployment({
      projectId,
      deployment: found.deployment,
      modelAssetId: model.asset.id,
      artifact: model.artifact,
      modelHash: model.hash,
      destination: parsed.data.destination,
      app: parsed.data.app,
      name: parsed.data.name,
    });
    if (!published.ok) return errorResult(published.reason);
    return okResult(json({ deployment: found.deployment.name, sentTo: DESTINATION_WORDS[parsed.data.destination], url: published.url, pythonRunsOn: published.runsOn, notes: published.notes.length > 0 ? published.notes : undefined }));
  },
};
