// The model graph's data shapes. They live apart from the canvas component so the code generators,
// the estimator and the tests can use them without loading the editor.

import type { DatasetMLSchema } from "@/lib/dataHub/schema/mlSchema";

export interface BuilderNodeData {
  id: string;
  type: string;
  x: number;
  y: number;
  config: Record<string, string | number>;
}

export interface Connection {
  id: string;
  fromNode: string;
  fromPort: number;
  toNode: string;
  toPort: number;
}

export interface SharedDataset {
  name: string;
  /** The Data Hub dataset these rows are from, and which version of it. A run records both, so a model says what it was trained on. */
  datasetId?: string;
  versionId?: string;
  versionNumber?: number;
  /** The number of the dataset's current version (the one the rest of the Studio sees), so a run on any other can be named for it (lib/ml/runContext.ts, modelNameForVersion). */
  currentVersionNumber?: number;
  headers: string[];
  rows: (string | number)[][];
  records: Record<string, string | number>[];
  queryBacked?: boolean;
  databaseToken?: string;
  serverDatasetId?: string;
  /** Target column(s)/image shape carried through from PrepFlow (see lib/dataHub/materialize.ts).
   *  DataSource (components/studio/StudioShell.tsx's activeDataset) structurally satisfies this — sharedDataset
   *  is always really a DataSource under the hood. */
  modelMeta?: {
    targetColumns?: string[];
    imageShape?: [number, number, number];
  };
  /** The Schema Editor's saved ML column roles (lib/dataHub/schema/mlSchema.ts) — see
   *  DataSource.mlSchema's own doc comment. Used to suggest a default target column when
   *  PrepFlow's modelMeta hasn't already set one, and by tfCodeGenerator.ts/classicalCodeGenerator.ts
   *  to exclude id/timestamp/group/ignore/unresolved columns from the auto-computed feature set. */
  mlSchema?: DatasetMLSchema;
}

export interface ModelGraph {
  nodes: BuilderNodeData[];
  connections: Connection[];
}

/** How the generated training code fits the model — the Training dialog's fields. */
export interface TrainingSettings {
  modelName: string;
  /** Epoch interval of the rolling checkpoint; 0 writes none. */
  checkpointFrequency: number;
  resume: boolean;
  epochs: number;
  batchSize: number;
  shuffle: boolean;
  earlyStoppingEnabled: boolean;
  earlyStoppingPatience: number;
  /** A saved model whose weights training begins from (its path in the model list); null starts from random weights. */
  startFrom: string | null;
}

export const DEFAULT_TRAINING: TrainingSettings = {
  modelName: "my-model",
  checkpointFrequency: 1,
  resume: false,
  epochs: 10,
  batchSize: 32,
  shuffle: true,
  earlyStoppingEnabled: false,
  earlyStoppingPatience: 3,
  startFrom: null,
};

/** What a modelGraph project asset keeps in metadata.graph. */
export interface PersistedModelGraph extends ModelGraph {
  viewport: {
    pan: { x: number; y: number };
    zoom: number;
    gridSnap: boolean;
  };
  training: Pick<TrainingSettings, "modelName" | "checkpointFrequency" | "resume"> & Partial<TrainingSettings>;
  datasetId?: string;
}

export type RuntimeTarget = "browser" | "remote";
export type RemoteRuntimeStatus = "disconnected" | "connecting" | "ready" | "running" | "reconnecting" | "error";
