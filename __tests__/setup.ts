// Register all transforms before any test runs
import "../lib/ml/preprocessing/transforms/index";
// Register all DataHub format descriptors before any test runs
import "../lib/dataHub/formats/index";
//
// Deliberately NOT registering lib/pipelines/adapters/index here: unlike the two imports above,
// that module's recipeAdapter transitively imports applyRecipe from lib/dataHub/transform/apply.ts
// — loading it globally, before any test file's own vi.mock() calls are hoisted, caches the REAL
// (unmocked) opfs/datasetStore/recipeStore/formats-registry modules apply.ts depends on, which
// silently breaks apply.test.ts's own mocks of those exact modules (confirmed by bisection: apply.
// test.ts fails in total isolation once this import is added here, and passes again once removed).
// Tests that need the adapter registry populated (e.g. coordinator.test.ts) import
// lib/pipelines/adapters/index themselves, scoped to their own module graph.

// The pipeline Build package step fetches the DLWAY runtime by a relative address; serve it from public/ as the dev server does.
import "./helpers/deployRuntimeFetch";
