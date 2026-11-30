import { beforeEach, describe, expect, it, vi } from "vitest";

// The project's blob store, in memory: content-addressed like the real one, with reference counts.
const blobs = new Map<string, Blob>();
const refs = new Map<string, number>();
let opfsAvailable = true;
vi.mock("@/lib/dataHub/storage/opfs", () => ({
  canUseOpfs: () => opfsAvailable,
  putBlob: async (_project: string, blob: Blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let h = 2166136261;
    for (const b of bytes) h = Math.imul(h ^ b, 16777619) >>> 0;
    const hash = `h${h.toString(16)}-${bytes.length}`;
    blobs.set(hash, blob);
    refs.set(hash, (refs.get(hash) ?? 0) + 1);
    return { hash, opfsKey: hash, size: bytes.length, deduped: false };
  },
  getBlobByHash: async (_project: string, hash: string) => blobs.get(hash) ?? null,
  releaseBlob: async (_project: string, hash: string) => {
    refs.set(hash, (refs.get(hash) ?? 1) - 1);
    if ((refs.get(hash) ?? 0) <= 0) blobs.delete(hash);
  },
}));

import { loadErrorAnalysis, loadRowPredictions, predictionsMetadata, putErrorAnalysis, putRowPredictions } from "@/lib/ml/errors/store";
import { buildRowPredictions } from "@/lib/ml/errors/rowPredictions";
import { analyseErrors } from "@/lib/ml/errors/analyze";

const sample = (flip = false) =>
  buildRowPredictions({
    task: "classification",
    classes: ["no", "yes"],
    keys: [0, 1, 2, 3],
    actual: [0, 1, 1, 0],
    predicted: flip ? [1, 1, 0, 0] : [0, 1, 0, 0],
    scores: [[0.9, 0.1], [0.2, 0.8], [0.7, 0.3], [0.6, 0.4]],
  });

beforeEach(() => {
  blobs.clear();
  refs.clear();
  opfsAvailable = true;
});

describe("keeping predictions with an evaluation", () => {
  it("stores them and reads them back through the evaluation's metadata", async () => {
    const ref = await putRowPredictions("p1", sample());
    expect(ref).toMatchObject({ rows: 4, rowsEvaluated: 4, keyKind: "position" });
    const metadata = predictionsMetadata(ref!);
    expect(metadata).toMatchObject({ predictionsHash: ref!.hash, predictionRows: 4, rowKey: "position" });
    const back = await loadRowPredictions("p1", metadata);
    expect(back!.actual).toEqual([0, 1, 1, 0]);
    expect(back!.predicted).toEqual([0, 1, 0, 0]);
  });

  it("lets go of the old copy when an evaluation is made again", async () => {
    const first = await putRowPredictions("p1", sample());
    const second = await putRowPredictions("p1", sample(true), first!.hash);
    expect(second!.hash).not.toBe(first!.hash);
    expect(blobs.has(first!.hash)).toBe(false);
    expect(blobs.has(second!.hash)).toBe(true);
  });

  it("is quietly absent without private storage, or when the blob is gone", async () => {
    opfsAvailable = false;
    expect(await putRowPredictions("p1", sample())).toBeNull();
    opfsAvailable = true;
    expect(await loadRowPredictions("p1", undefined)).toBeNull();
    expect(await loadRowPredictions("p1", { predictionsHash: "missing" })).toBeNull();
  });
});

describe("keeping the analysis", () => {
  it("is returned while it matches the predictions, and not once they have changed", async () => {
    const ref = (await putRowPredictions("p1", sample()))!;
    const analysis = analyseErrors(sample());
    const fields = (await putErrorAnalysis("p1", analysis, ref.hash))!;
    const metadata = { ...predictionsMetadata(ref), ...fields };
    const back = await loadErrorAnalysis("p1", metadata);
    expect(back).toEqual(analysis);
    // The evaluation was run again: new predictions, so the old analysis is not shown.
    const again = (await putRowPredictions("p1", sample(true)))!;
    expect(await loadErrorAnalysis("p1", { ...metadata, ...predictionsMetadata(again) })).toBeNull();
  });

  it("is ignored when made by another version of the analysis, or unreadable", async () => {
    const ref = (await putRowPredictions("p1", sample()))!;
    const fields = (await putErrorAnalysis("p1", analyseErrors(sample()), ref.hash))!;
    const metadata = { ...predictionsMetadata(ref), ...fields };
    expect(await loadErrorAnalysis("p1", { ...metadata, errorAnalysisVersion: 99 })).toBeNull();
    blobs.set(String(fields.errorAnalysisHash), new Blob(["not json"]));
    expect(await loadErrorAnalysis("p1", metadata)).toBeNull();
  });
});
