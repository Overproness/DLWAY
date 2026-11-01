// Keeping a finished browser run in the project folder's portable layout, when the project has one (lib/portable/browserRun.ts says what is written and
// what is checked). Called when a Model Builder run ends and its model has been kept. It never asks the person anything, never prompts for the folder
// (a browser only prompts inside a click), and says nothing when there is nothing to do: a project with no folder, or no exported design, simply has no
// portable runs. It says something only when it had a portable project to put the run in and could not, and why.

import { isValidModelArtifactFile } from "@/lib/ml/modelArtifact";
import type { RunContext } from "@/lib/ml/runContext";
import { describeFolderError, accessProjectFolder, readBytesFrom, writeFileInto } from "@/lib/pipelines/portability/projectFolder";
import { getAsset, upsertAsset } from "@/lib/project-store";
import { buildBrowserRun, type BrowserRunEpoch } from "./browserRun";
import { projectSchema } from "./schema";
import { readProjectIndex } from "./write";
import { weightsOfArtifact, type ArtifactWeights } from "./weights/convert";
import type { BuilderNodeData, Connection, TrainingSettings } from "@/components/studio/builder/types";

export interface KeepRunInput {
  projectId: string;
  context: RunContext | null;
  /** The model the run produced: handed back by the worker, or the path of the artifact it wrote into the folder. */
  artifact?: ArtifactWeights | null;
  artifactPath?: string | null;
  epochs: readonly { epoch: number; totalEpochs?: number; loss?: number; valLoss?: number; accuracy?: number; valAccuracy?: number }[];
  startedAt: number | null;
  /** The Web Studio's record of the run (a `trainingRun` asset), to say where its portable copy is. */
  trainingRunId?: string | null;
  now?: number;
}

export type KeepRunResult = { kind: "none" } | { kind: "kept"; runId: string; path: string } | { kind: "skipped"; reason: string };

const split = (path: string): [string[], string] => {
  const parts = path.split("/");
  return [parts.slice(0, -1), parts[parts.length - 1]];
};

export async function keepRunInPortableFolder(input: KeepRunInput): Promise<KeepRunResult> {
  const { context } = input;
  if (!context || context.source !== "builder" || !context.modelGraphId || !context.design) return { kind: "none" };
  try {
    const access = await accessProjectFolder(input.projectId, { prompt: false });
    if (!access.ok) return { kind: "none" };
    const root = access.root;
    const index = await readProjectIndex(root);
    if (!index) return { kind: "none" };
    const design = index.designs.find((d) => d.id === context.modelGraphId);
    if (!design) return { kind: "none" };

    const [irSegments] = split(`${design.path}/ir.json`);
    const irBytes = await readBytesFrom(root, irSegments, "ir.json");
    if (!irBytes) return { kind: "skipped", reason: `${design.path}/ir.json is not in the folder` };

    let artifact = input.artifact ?? null;
    if (!artifact && input.artifactPath) {
      const [segments, name] = split(input.artifactPath);
      const bytes = await readBytesFrom(root, segments, name);
      const parsed: unknown = bytes ? JSON.parse(new TextDecoder().decode(bytes)) : null;
      if (isValidModelArtifactFile(parsed)) artifact = parsed;
    }
    if (!artifact) return { kind: "skipped", reason: "the model the run made could not be read back" };

    const epochs: BrowserRunEpoch[] = input.epochs.filter((e): e is typeof e & { loss: number } => typeof e.loss === "number" && Number.isFinite(e.loss)).map((e) => ({ ...e, loss: e.loss }));
    const built = await buildBrowserRun({
      index,
      ir: JSON.parse(new TextDecoder().decode(irBytes)),
      snapshot: { id: context.modelGraphId, nodes: context.design.nodes as BuilderNodeData[], connections: context.design.connections as Connection[], training: context.design.training as Partial<TrainingSettings> },
      datasetVersionId: context.datasetVersionId,
      weights: weightsOfArtifact(artifact),
      epochs,
      startedAt: input.startedAt,
      finishedAt: input.now ?? Date.now(),
    });
    if (!built.ok) return { kind: "skipped", reason: built.reason };

    // Another app (the Desktop) may have written the project since it was read: then this run is left out rather than overwrite what it wrote.
    const current = await readProjectIndex(root);
    if ((current?.revision ?? 0) !== index.revision) return { kind: "skipped", reason: "the project's dlway.json changed while the run was ending (another app wrote to it)" };
    for (const file of built.files) {
      const [segments, name] = split(file.path);
      await writeFileInto(root, segments, name, file.bytes, "fail");
    }
    await writeFileInto(root, [], "dlway.json", new TextEncoder().encode(JSON.stringify(projectSchema.parse(built.project), null, 2) + "\n"), "replace");

    if (input.trainingRunId && getAsset(input.trainingRunId, input.projectId)) {
      const existing = getAsset(input.trainingRunId, input.projectId)!;
      upsertAsset({ ...existing, metadata: { runtime: "browser-tfjs", seed: readSeed(built.files), portableRunId: built.runId, portableRunPath: built.path } }, input.projectId);
    }
    return { kind: "kept", runId: built.runId, path: built.path };
  } catch (error) {
    return { kind: "skipped", reason: describeFolderError(error) };
  }
}

function readSeed(files: { path: string; bytes: Uint8Array }[]): number | undefined {
  const run = files.find((f) => f.path.endsWith("/run.json"));
  if (!run) return undefined;
  const seed = (JSON.parse(new TextDecoder().decode(run.bytes)) as { seed?: unknown }).seed;
  return typeof seed === "number" ? seed : undefined;
}
