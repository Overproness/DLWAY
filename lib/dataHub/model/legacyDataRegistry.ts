// Drop-in replacement for app/studio/page.tsx's old dataSourceFromAsset/dataRegistryFromProject
// pair — same signature, same call site (the subscribeProject-driven async catch-up effect),
// same "sources sorted, activeId falls back to the first source" behavior. The only thing that
// changes is what it reads from: the properly-typed Dataset/DatasetVersion/DatasetAsset model
// (via datasetStore) instead of a hand-maintained field allowlist reconstructed straight from
// ProjectAsset.metadata, which is what let fields silently go missing before.
//
// This is a "minimal, behavior-preserving swap," deliberately: it does not change *when*
// dataRegistry recomputes (still driven by the same studio:projectChanged notifications
// DataHub.tsx/PrepFlow already trigger via their existing upsertAsset calls) or *how* writes
// happen (DataHub.tsx/PrepFlow's onDataRegistryChange callback is still a plain setState,
// completely unchanged) — only the correctness of what gets read back.

import type { DataRegistry, DataSource } from "@/lib/dataHub/types";
import type { StudioProject } from "@/lib/project-store";
import { useDatasetStore } from "../store/datasetStore";
import { datasetToDataSource } from "./toLegacyDataSource";
import { createEngine } from "@/lib/dataHub/engine";
import type { EngineHandle } from "@/lib/dataHub/engine";

export async function legacyDataRegistryFromProject(project: StudioProject | null): Promise<DataRegistry> {
  if (!project) return { sources: [], activeId: null };

  await useDatasetStore.getState().load(project.id);
  const { datasets, datasetOrder, versions } = useDatasetStore.getState();

  // Matches the old dataSourceFromAsset/dataRegistryFromProject's own archived-status filter —
  // Dataset.id === ProjectAsset.id by construction (see migrate.ts), so this is the same check.
  const visibleIds = datasetOrder.filter((id) => project.assets[id]?.status !== "archived");

  // Lazily created, and only once per call: most projects today have zero real (non-legacy)
  // blobs, so most calls to legacyDataRegistryFromProject should never pay DuckDB's boot cost.
  // Shared across every dataset in this batch rather than one connection each (engine/duckdb.ts's
  // own doc comment: "callers should hold onto and reuse the returned handle rather than creating
  // one per query") — closed once the whole batch is done, win or lose.
  // Boxed rather than a bare `let`: TypeScript's control-flow analysis narrows a bare
  // closure-reassigned `let` to `never` by the time it's read back in the `finally` below (a
  // real TS quirk, confirmed in isolation — reading it into an explicitly-typed local didn't
  // help either, only wrapping it in an object did), so this sidesteps the question rather than
  // depending on understanding exactly why, the same call made for the deferred-setState-updater
  // bug found earlier this session.
  const engineBox: { current: EngineHandle | null; failed: boolean } = { current: null, failed: false };
  const getEngine = async (): Promise<EngineHandle | null> => {
    if (engineBox.current) return engineBox.current;
    if (engineBox.failed) return null;
    try {
      engineBox.current = await createEngine();
      return engineBox.current;
    } catch {
      engineBox.failed = true;
      return null;
    }
  };

  try {
    const sources = (
      await Promise.all(
        visibleIds.map((id) => {
          const dataset = datasets[id];
          const version = versions[dataset.currentVersionId];
          if (!version) return Promise.resolve(null);
          return datasetToDataSource(dataset, version, getEngine);
        }),
      )
    )
      .filter((source): source is DataSource => source !== null)
      // Matches the old dataRegistryFromProject's own sort exactly — datasetOrder itself is
      // sorted by updatedAt (a different, "recently touched" semantic that would reorder the
      // list on every re-import), so the final legacy-compatible output is re-sorted here by
      // addedAt to preserve "most recently added" ordering unchanged.
      .sort((a, b) => b.addedAt - a.addedAt);

    const requested = project.active.datasetId;
    return {
      sources,
      activeId: requested && sources.some((source) => source.id === requested) ? requested : (sources[0]?.id ?? null),
    };
  } finally {
    await engineBox.current?.close().catch(() => {});
  }
}
