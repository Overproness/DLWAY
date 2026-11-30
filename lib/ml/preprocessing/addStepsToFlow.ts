// Puts a list of PrepFlow steps on the canvas, chained one after another, for whatever wants to hand a person a ready-made flow: the Signal Lab and the Image Lab
// (their "same in PrepFlow" tab), a pipeline template, the Copilot. The steps are made with the canvas's own actions, so they look and undo like steps a person
// added by hand, and they stay unrun: nothing is computed until PrepFlow shows them.

import { getTransform } from "./registry";
import { usePrepFlowStore } from "./prepFlowStore";

export interface FlowStepSpec {
  transformId: string;
  /** The settings to give the step. */
  params: Record<string, unknown>;
}

export interface AddedSteps {
  /** The new steps, in order. */
  nodeIds: string[];
  /** The Source node they hang from, when a dataset was given. */
  sourceNodeId: string | null;
  /** Steps that could not be added, with why. */
  refused: string[];
}

/**
 * Adds the steps as a chain. With a dataset, the chain starts at that dataset's Source node (attached if it is not on the canvas yet); without one, it starts
 * loose and the person connects it. The steps are added as a new branch: nothing already on the canvas is moved or changed.
 */
export function addStepsToFlow(input: { datasetId?: string | null; datasetName?: string; steps: readonly FlowStepSpec[] }): AddedSteps {
  const store = usePrepFlowStore.getState();
  store.ensureGraph();
  let after: string | undefined;
  let sourceNodeId: string | null = null;
  if (input.datasetId) {
    store.attachDataset(input.datasetId, input.datasetName ?? input.datasetId);
    sourceNodeId = `source-${input.datasetId}`;
    after = sourceNodeId;
  }
  const nodeIds: string[] = [];
  const refused: string[] = [];
  for (const step of input.steps) {
    if (!getTransform(step.transformId)) {
      refused.push(`${step.transformId} is not a PrepFlow step in this version.`);
      continue;
    }
    const id = usePrepFlowStore.getState().insertStep(step.transformId, after);
    if (!id) {
      refused.push(`${step.transformId} could not be added after the step before it.`);
      continue;
    }
    usePrepFlowStore.getState().configureNode(id, step.params);
    nodeIds.push(id);
    after = id;
  }
  return { nodeIds, sourceNodeId, refused };
}
