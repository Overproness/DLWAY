// Side-effect registration module — mirrors lib/ml/preprocessing/transforms/index.ts and
// lib/dataHub/formats/index.ts's own convention exactly (both are imported by __tests__/setup.ts
// for the same reason: importing this module is what populates the registry, without any
// component file needing to know these adapters exist).

import { readDatasetAdapter } from "./readDatasetAdapter";
import { recipeAdapter } from "./recipeAdapter";
import { prepFlowGraphAdapter } from "./prepFlowGraphAdapter";
import { readModelAdapter } from "./readModelAdapter";
import { splitDatasetAdapter } from "./splitDatasetAdapter";
import { trainModelGraphAdapter } from "./trainModelGraphAdapter";
import { evaluateModelAdapter } from "./evaluateModelAdapter";
import { batchPredictAdapter } from "./batchPredictAdapter";
import { fitPreprocessingAdapter } from "./fitPreprocessingAdapter";
import { applyPreprocessingAdapter } from "./applyPreprocessingAdapter";
import { readFittedAdapter } from "./readFittedAdapter";
import { qualityGateAdapter } from "./qualityGateAdapter";
import { buildPackageAdapter } from "./buildPackageAdapter";
import { fineTuneModelAdapter } from "./fineTuneModelAdapter";
import { exportFineTuneScriptAdapter } from "./exportFineTuneScriptAdapter";
import { runCodeAdapter } from "./runCodeAdapter";
import { refreshDashboardAdapter } from "./refreshDashboardAdapter";
import { validateDatasetAdapter } from "./validateDatasetAdapter";
import { branchAdapter } from "./branchAdapter";
import { mergeAdapter } from "./mergeAdapter";
import { stopAdapter } from "./stopAdapter";
import { saveFilesAdapter } from "./saveFilesAdapter";
import { trainClassicalAdapter } from "./trainClassicalAdapter";
import { runPipelineAdapter } from "./runPipelineAdapter";
import { newRowsAdapter } from "./newRowsAdapter";
import { upsertRowsAdapter } from "./upsertRowsAdapter";
import { fetchUrlAdapter } from "./fetchUrlAdapter";
import { replacePartitionsAdapter } from "./replacePartitionsAdapter";
import { refreshKaggleAdapter } from "./refreshKaggleAdapter";
import { refreshHuggingFaceAdapter } from "./refreshHuggingFaceAdapter";
import { refreshDatabaseAdapter } from "./refreshDatabaseAdapter";
import { registerOperationAdapter } from "./registry";

registerOperationAdapter(readDatasetAdapter);
registerOperationAdapter(recipeAdapter);
registerOperationAdapter(prepFlowGraphAdapter);
registerOperationAdapter(readModelAdapter);
registerOperationAdapter(splitDatasetAdapter);
registerOperationAdapter(trainModelGraphAdapter);
registerOperationAdapter(evaluateModelAdapter);
registerOperationAdapter(batchPredictAdapter);
registerOperationAdapter(fitPreprocessingAdapter);
registerOperationAdapter(applyPreprocessingAdapter);
registerOperationAdapter(readFittedAdapter);
registerOperationAdapter(qualityGateAdapter);
registerOperationAdapter(buildPackageAdapter);
registerOperationAdapter(fineTuneModelAdapter);
registerOperationAdapter(exportFineTuneScriptAdapter);
registerOperationAdapter(runCodeAdapter);
registerOperationAdapter(refreshDashboardAdapter);
registerOperationAdapter(validateDatasetAdapter);
registerOperationAdapter(branchAdapter);
registerOperationAdapter(mergeAdapter);
registerOperationAdapter(stopAdapter);
registerOperationAdapter(saveFilesAdapter);
registerOperationAdapter(trainClassicalAdapter);
registerOperationAdapter(runPipelineAdapter);
registerOperationAdapter(newRowsAdapter);
registerOperationAdapter(upsertRowsAdapter);
registerOperationAdapter(fetchUrlAdapter);
registerOperationAdapter(replacePartitionsAdapter);
registerOperationAdapter(refreshKaggleAdapter);
registerOperationAdapter(refreshHuggingFaceAdapter);
registerOperationAdapter(refreshDatabaseAdapter);
