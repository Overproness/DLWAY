// A model a run saved in the project folder, scored on the rows it used. A model kept in this browser is scored as it is kept; one written to the folder is a file only, with no
// asset and no evaluation, which left Compare models and the Errors tab empty after a training run in a project that has a folder. This reads the file back, registers it in this
// browser once (the copy Deployment makes too; the same content is never registered twice) and scores that.

import { importDiskModel } from "./browserModels";
import { readModelArtifact } from "./modelRegistry";
import { recordNeuralRunEvaluations, type NeuralRunInput } from "./runEvaluation";

export interface ScoreFolderModelInput {
  /** The project folder. */
  folder: Parameters<typeof readModelArtifact>[0];
  /** The model file, relative to the folder ("models/my-model.json"). */
  path: string;
  projectId: string;
  name: string;
  records: NeuralRunInput["records"];
  headers: NeuralRunInput["headers"];
  /** The graph, dataset and version the run came from, so the evaluation is linked to them. */
  inputs?: string[];
  /** The assets the model's own asset derives from (the training run, usually). */
  modelInputs?: string[];
  /** The column the model predicts. A file does not say which (the run knows it from the Output layer), and without it the model cannot be scored. */
  targetColumn?: string | null;
  /** What else the run knows about the model, recorded on its asset (the graph and the dataset it came from). */
  metadata?: Record<string, unknown>;
}

export interface ScoreFolderModelDeps {
  read?: typeof readModelArtifact;
  register?: typeof importDiskModel;
  record?: typeof recordNeuralRunEvaluations;
}

/** A line for the run log: scored, or why not. Never throws. */
export async function scoreFolderModel(input: ScoreFolderModelInput, deps: ScoreFolderModelDeps = {}): Promise<{ ok: boolean; message: string }> {
  const read = deps.read ?? readModelArtifact;
  const register = deps.register ?? importDiskModel;
  const record = deps.record ?? recordNeuralRunEvaluations;
  try {
    const artifact = await read(input.folder, input.path);
    if (!artifact) return { ok: false, message: `"${input.name}" was not scored: the saved file could not be read back.` };
    const registered = await register(input.projectId, { path: input.path, savedAt: artifact.savedAt }, artifact, {
      inputs: input.modelInputs,
      metadata: { ...input.metadata, ...(input.targetColumn ? { targetColumn: input.targetColumn } : {}) },
    });
    if (!registered) return { ok: false, message: `"${input.name}" was not scored: it could not be kept in this browser.` };
    const result = await record({
      projectId: input.projectId,
      modelAssetId: registered.asset.id,
      artifact,
      records: input.records,
      headers: input.headers,
      inputs: input.inputs,
    });
    return result.ok
      ? { ok: true, message: `Scored "${input.name}": ${result.message} See Compare models and the Errors tab.` }
      : { ok: false, message: `"${input.name}" was not scored: ${result.message}` };
  } catch (error) {
    return { ok: false, message: `"${input.name}" was not scored: ${error instanceof Error ? error.message : String(error)}` };
  }
}
