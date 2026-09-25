// Which output port may feed which input port. Kinds must match, except that a `DatasetPartitions`
// or `PredictionDataset` output IS a dataset (a version whose rows carry a split column, or the
// input rows plus predictions), so it may feed a plain `Dataset` input. The reverse never holds:
// a plain dataset has no partitions to train on.

import type { ArtifactKind } from "../types";

const SUBTYPES: Partial<Record<ArtifactKind, ArtifactKind[]>> = {
  Dataset: ["DatasetPartitions", "PredictionDataset"],
};

export function portKindsCompatible(source: ArtifactKind, target: ArtifactKind): boolean {
  return source === target || (SUBTYPES[target]?.includes(source) ?? false);
}
