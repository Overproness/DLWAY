// Display names for the operations the editor knows about — shared by the canvas node, the config
// sheet and the run details, so a new operation is named in one place.

export const OPERATION_LABELS: Record<string, string> = {
  "dataHub.readDataset": "Read Dataset",
  "dataHub.applyRecipe": "Apply Recipe",
  "prepFlow.runGraph": "Run PrepFlow",
  "ml.readModel": "Use Model",
  "ml.splitDataset": "Split Dataset",
  "ml.trainModelGraph": "Train Model",
  "ml.trainClassical": "Train Classical Model",
  "ml.tuneClassical": "Tune Classical Model",
  "ml.tuneNeural": "Tune Neural Network",
  "ml.evaluateModel": "Evaluate Model",
  "ml.batchPredict": "Batch Predict",
  "ml.fitPreprocessing": "Fit Preprocessing",
  "ml.applyPreprocessing": "Apply Preprocessing",
  "ml.readFitted": "Use Fitted Preprocessing",
  "ml.qualityGate": "Quality Gate",
  "deploy.buildPackage": "Build Package",
  "ml.fineTuneModel": "Fine-tune Model",
  "ml.exportFineTuneScript": "Export Fine-tune Script",
  "code.runScript": "Run Code",
  "report.refreshDashboard": "Refresh Dashboard",
  "data.validateDataset": "Validate Data",
  "data.newRows": "New Rows",
  "data.upsertRows": "Upsert Rows",
  "data.runSql": "Run SQL",
  "data.replacePartitions": "Replace Partitions",
  "data.fetchUrl": "Fetch from URL",
  "data.refreshKaggle": "Refresh from Kaggle",
  "data.refreshHuggingFace": "Refresh from Hugging Face",
  "data.refreshDatabase": "Refresh from Database",
  "data.writeDatabase": "Write to Database",
  "control.branch": "Branch",
  "control.merge": "Merge",
  "control.stop": "Stop",
  "files.saveToFolder": "Save Files",
  "pipeline.run": "Run Pipeline",
};

export function operationLabel(operationId: string): string {
  return OPERATION_LABELS[operationId] ?? operationId;
}

/** Ports whose name alone doesn't say what goes in: shown next to the handle when a node has more
 *  than one input, so two edges into "Evaluate Model" can't be confused. */
export const PORT_LABELS: Record<string, string> = {
  primary: "data",
  data: "data",
  other: "other",
  third: "third",
  model: "model",
  output: "output",
  partitions: "partitions",
  metrics: "metrics",
  predictions: "predictions",
  fitted: "fitted",
  baseline: "baseline",
  decision: "decision",
  package: "package",
  files: "files",
  snapshot: "snapshot",
  report: "report",
  value: "route",
  check: "test",
  then: "then",
  else: "else",
  a: "first",
  b: "second",
  after: "after",
  result: "result",
};
