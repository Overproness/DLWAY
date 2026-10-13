// What refers to something the person is about to delete, in words, for the confirm step: "used by the pipeline “Weekly refresh”",
// "a model trained on it". Read as text, as compaction does: an id is unique enough that finding it anywhere in a pipeline, a run's
// results or an asset means that thing refers to it. Compaction keeps its own copy of the idea; this one is for whole items.

import { getProjectAssets, type ProjectAsset } from "@/lib/project-store";
import { listDefinitionsByProject, listRevisionsByDefinition } from "@/lib/pipelines/definitions/revisionStore";
import { getNodeRuns, queryRunsByProject } from "@/lib/pipelines/runs/store";

const MAX_REASONS = 12;

function describeAsset(asset: ProjectAsset): string {
  if (asset.id === "visual-report-main") return "pinned by the dashboard";
  const kind = asset.type.replace(/([A-Z])/g, " $1").toLowerCase();
  return `used by the ${kind} “${asset.name}”`;
}

export interface DependentsOptions {
  /** Assets that belong to the thing itself (a dataset's own entries and its versions'), which are bookkeeping and not a reference. */
  ownAssetIds?: Set<string>;
  /** A pipeline that is itself being deleted does not count as depending on what it names. */
  ignoreDefinitionId?: string;
}

/** Everything in the project that names any of `ids`. Empty when nothing does. */
export async function findDependents(projectId: string, ids: string[], options: DependentsOptions = {}): Promise<string[]> {
  const wanted = ids.filter((id) => id.length > 0);
  if (wanted.length === 0) return [];
  const reasons: string[] = [];
  const note = (reason: string) => {
    if (!reasons.includes(reason)) reasons.push(reason);
  };
  const names = (source: unknown) => {
    const text = JSON.stringify(source) ?? "";
    return wanted.some((id) => text.includes(id));
  };

  const definitions = (await listDefinitionsByProject(projectId)).filter((d) => d.id !== options.ignoreDefinitionId);
  const nameOf = new Map(definitions.map((d) => [d.id, d.name]));
  for (const definition of definitions) {
    let used = names(definition.draft?.nodes ?? []);
    if (!used) for (const revision of await listRevisionsByDefinition(definition.id)) if (names(revision.nodes)) { used = true; break; }
    if (used) note(`used by the pipeline “${definition.name}”`);
  }

  // The history of runs is a record of what ran, not something a delete leaves broken: say so once per pipeline.
  const runsNaming = new Set<string>();
  for (const run of await queryRunsByProject(projectId)) {
    if (!nameOf.has(run.definitionId) || runsNaming.has(run.definitionId)) continue;
    if (names({ a: run.resolvedInputManifest, b: run.outputRefs })) {
      runsNaming.add(run.definitionId);
      continue;
    }
    for (const nodeRun of await getNodeRuns(run.id)) {
      if (names({ a: nodeRun.outputCommitRefs, b: nodeRun.outputsByPort, c: nodeRun.watermark })) {
        runsNaming.add(run.definitionId);
        break;
      }
    }
  }
  for (const definitionId of runsNaming) note(`in the run history of the pipeline “${nameOf.get(definitionId)}”`);

  for (const asset of getProjectAssets(projectId)) {
    if (options.ownAssetIds?.has(asset.id)) continue;
    if (wanted.includes(asset.id)) continue;
    if (asset.inputs.some((id) => wanted.includes(id)) || names(asset.metadata)) note(describeAsset(asset));
  }

  if (reasons.length <= MAX_REASONS) return reasons;
  return [...reasons.slice(0, MAX_REASONS), `and ${reasons.length - MAX_REASONS} more`];
}
