// Runtime (zod) validation for exactly what P0 validates at call time — not a schema per type in
// types.ts. Mirrors this repo's existing zod v4 style (e.g. app/api/studio/database/connections/
// route.ts's z.record(z.string(), z.unknown()) two-arg form).

import { z } from "zod";

export const datasetVersionPolicySchema = z.discriminatedUnion("policy", [
  z.object({ policy: z.literal("pinned"), versionId: z.string().min(1) }),
  z.object({ policy: z.literal("latestReady") }),
]);

export type DatasetVersionPolicyInput = z.infer<typeof datasetVersionPolicySchema>;

export const datasetOutputPolicySchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("dedicated"), name: z.string().trim().min(1).max(120).optional() }),
  z.object({ mode: z.literal("existing"), datasetId: z.string().min(1) }),
]);

/** A node's own version pin/latest choice for one dataset it reads. */
export const datasetBindingSchema = z.object({
  datasetId: z.string().min(1),
  policy: datasetVersionPolicySchema,
});

export const recipeAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  datasetId: z.string().min(1),
  primary: datasetVersionPolicySchema,
  recipeAssetId: z.string().min(1),
  secondary: z.record(z.string(), datasetVersionPolicySchema).optional(),
  label: z.string().optional(),
  parameterValues: z.record(z.string(), z.unknown()).optional(),
  output: datasetOutputPolicySchema.optional(),
});

export type RecipeAdapterConfigInput = z.infer<typeof recipeAdapterConfigSchema>;

export const readDatasetAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  datasetId: z.string().min(1),
  policy: datasetVersionPolicySchema,
});

export type ReadDatasetAdapterConfigInput = z.infer<typeof readDatasetAdapterConfigSchema>;

export const prepFlowGraphAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  prepFlowAssetId: z.string().min(1),
  /** Keyed by the saved graph's source node id: which dataset (and version) feeds that source. */
  sources: z.record(z.string(), datasetBindingSchema),
  output: datasetOutputPolicySchema.optional(),
});

export type PrepFlowGraphAdapterConfigInput = z.infer<typeof prepFlowGraphAdapterConfigSchema>;

export const readModelAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  modelAssetId: z.string().min(1),
});

export type ReadModelAdapterConfigInput = z.infer<typeof readModelAdapterConfigSchema>;

export const splitDatasetAdapterConfigSchema = z
  .object({
    projectId: z.string().min(1),
    /** The test partition is whatever the train and validation fractions leave over. */
    trainFraction: z.number().min(0.01).max(0.98),
    valFraction: z.number().min(0).max(0.98),
    splitMode: z.enum(["random", "stratified", "sequential"]),
    randomSeed: z.number().int(),
    /** The class column a stratified split keeps in proportion across partitions. */
    stratifyColumn: z.string().min(1).optional(),
    output: datasetOutputPolicySchema.optional(),
  })
  .refine((c) => c.trainFraction + c.valFraction < 1, { message: "The train and validation fractions must leave some rows for the test set." })
  .refine((c) => c.splitMode !== "stratified" || !!c.stratifyColumn, { message: "Pick the column to stratify on." });

export type SplitDatasetAdapterConfigInput = z.infer<typeof splitDatasetAdapterConfigSchema>;

export const trainModelGraphAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  /** The Model Builder graph (a `modelGraph` asset) to train; its layers and training settings are read at run time. */
  modelGraphAssetId: z.string().min(1),
  modelName: z.string().trim().min(1).max(80).optional(),
});

export type TrainModelGraphAdapterConfigInput = z.infer<typeof trainModelGraphAdapterConfigSchema>;

export const evaluateModelAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  partition: z.enum(["test", "val"]),
  targetColumn: z.string().trim().min(1).optional(),
});

export type EvaluateModelAdapterConfigInput = z.infer<typeof evaluateModelAdapterConfigSchema>;

export const batchPredictAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  batchSize: z.number().int().min(1).max(50_000).optional(),
  includeProbabilities: z.boolean().optional(),
  onBadRows: z.enum(["mark", "fail"]).optional(),
  output: datasetOutputPolicySchema.optional(),
});

export type BatchPredictAdapterConfigInput = z.infer<typeof batchPredictAdapterConfigSchema>;

export const fitPreprocessingAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  prepFlowAssetId: z.string().min(1),
  output: datasetOutputPolicySchema.optional(),
});

export type FitPreprocessingAdapterConfigInput = z.infer<typeof fitPreprocessingAdapterConfigSchema>;

export const applyPreprocessingAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  output: datasetOutputPolicySchema.optional(),
});

export type ApplyPreprocessingAdapterConfigInput = z.infer<typeof applyPreprocessingAdapterConfigSchema>;

export const gateConditionSchema = z.object({
  metric: z.string().min(1),
  op: z.enum([">=", ">", "<=", "<"]),
  value: z.number().finite(),
  against: z.enum(["threshold", "baseline"]),
});

export const qualityGateAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  conditions: z.array(gateConditionSchema).min(1, "Add at least one condition.").max(20),
});

export type QualityGateAdapterConfigInput = z.infer<typeof qualityGateAdapterConfigSchema>;

export const fineTuneModelAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  epochs: z.number().int().min(1).max(1000),
  batchSize: z.number().int().min(1).max(4096),
  learningRate: z.number().gt(0).max(1),
  /** 0 keeps every layer trainable; N trains only the last N layers and freezes the rest (transfer learning). */
  trainableLayers: z.number().int().min(0).max(100),
  /** The column to fit against; a model that records its own target needs none. */
  targetColumn: z.string().trim().min(1).optional(),
  modelName: z.string().trim().min(1).max(80).optional(),
  /** The saved fine-tune recipe this step was made from, kept as provenance. */
  recipeAssetId: z.string().min(1).optional(),
});

export type FineTuneModelAdapterConfigInput = z.infer<typeof fineTuneModelAdapterConfigSchema>;

export const exportFineTuneScriptAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  /** A Hugging Face Hub model id such as "distilbert-base-uncased" or "org/model". */
  hfModelId: z.string().trim().regex(/^[\w.-]+(\/[\w.-]+)?$/, 'Enter a Hugging Face model id such as "distilbert-base-uncased" or "org/model".'),
  task: z.string().trim().min(1),
  textColumn: z.string().trim().min(1, "Pick the column that holds the text."),
  labelColumn: z.string().trim().min(1).optional(),
  epochs: z.number().int().min(1).max(1000),
  batchSize: z.number().int().min(1).max(1024),
  learningRate: z.number().gt(0).max(1),
  loraR: z.number().int().min(1).max(256),
  loraAlpha: z.number().int().min(1).max(1024),
  loraDropout: z.number().min(0).max(0.9),
  outputName: z.string().trim().min(1).max(80).optional(),
});

export type ExportFineTuneScriptAdapterConfigInput = z.infer<typeof exportFineTuneScriptAdapterConfigSchema>;

export const refreshDashboardAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  /** The dataset the dashboard's widgets read (the dashboard's data slot). */
  datasetId: z.string().min(1, "Pick the dataset the dashboard reads."),
});

export type RefreshDashboardAdapterConfigInput = z.infer<typeof refreshDashboardAdapterConfigSchema>;

const constraintBase = { id: z.string().min(1), column: z.string().trim().min(1, "Pick the column this rule checks.") };
export const constraintSchema = z.discriminatedUnion("kind", [
  z.object({ ...constraintBase, kind: z.literal("range"), min: z.number().finite().optional(), max: z.number().finite().optional() }).refine((c) => c.min !== undefined || c.max !== undefined, { message: "A range rule needs a minimum, a maximum, or both." }),
  z.object({ ...constraintBase, kind: z.literal("unique") }),
  z.object({ ...constraintBase, kind: z.literal("not-null") }),
]);

export const validateDatasetAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  useDatasetConstraints: z.boolean(),
  requiredColumns: z.array(z.string().trim().min(1)).max(200),
  minRows: z.number().int().min(1).optional(),
  extraConstraints: z.array(constraintSchema).max(50),
  onViolation: z.enum(["fail", "warn"]),
});

export type ValidateDatasetAdapterConfigInput = z.infer<typeof validateDatasetAdapterConfigSchema>;

export const CODE_MAX_CHARS = 200_000;

export const runCodeAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  runtime: z.enum(["javascript", "python"]),
  /** The script this step runs — its own copy, so editing the source file later never changes it. */
  code: z.string().min(1, "Enter the code to run.").max(CODE_MAX_CHARS),
  source: z.object({ origin: z.enum(["inline", "project-file"]), path: z.string().optional(), importedAt: z.number().optional() }),
  /** Local files a JavaScript script requires, copied along with it (project path -> content). */
  files: z.record(z.string(), z.string().max(CODE_MAX_CHARS)).optional(),
  /** Pyodide packages a Python script needs loaded first (numpy, pandas, ...). */
  packages: z.array(z.string().regex(/^[A-Za-z0-9_.-]+$/, "Package names may only contain letters, digits, dots, dashes and underscores.")).max(20).optional(),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  timeoutSec: z.number().int().min(1).max(600),
  trust: z.object({ codeHash: z.string().min(1), trustedAt: z.number() }).optional(),
  output: datasetOutputPolicySchema.optional(),
});

export type RunCodeAdapterConfigInput = z.infer<typeof runCodeAdapterConfigSchema>;

export const PACKAGE_TARGETS = ["browserDemo", "modelFile"] as const;

export const buildPackageAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  /** What the package contains: a standalone page that runs the model in a browser, and/or the model file itself. */
  targets: z
    .array(z.enum(PACKAGE_TARGETS))
    .min(1, "Pick at least one thing to package.")
    .refine((targets) => new Set(targets).size === targets.length, { message: "Each package target can be listed once." }),
  packageName: z.string().trim().min(1).max(80).optional(),
  /** Run the model once on a check input and refuse to build a package it can't answer. */
  smokeCheck: z.boolean(),
});

export type BuildPackageAdapterConfigInput = z.infer<typeof buildPackageAdapterConfigSchema>;

export const readFittedAdapterConfigSchema = z.object({
  projectId: z.string().min(1),
  fittedAssetId: z.string().min(1),
});

export type ReadFittedAdapterConfigInput = z.infer<typeof readFittedAdapterConfigSchema>;

export const capabilityDescriptorSchema = z.object({
  name: z.string(),
  label: z.string(),
  webStudioSession: z.object({ supported: z.boolean(), description: z.string() }),
});
