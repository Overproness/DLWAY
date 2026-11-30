// Telling a lost GPU from other failures, and the batch to try next (M7).

import { describe, expect, it } from "vitest";
import { GPU_LOST_MESSAGE, looksLikeGpuLoss, smallerBatch } from "../../lib/training/gpuLoss";

describe("a lost GPU", () => {
  it("is told by the worker's message and by what the browser reports, and not by other errors", () => {
    for (const line of [
      GPU_LOST_MESSAGE,
      "Error: Device was lost",
      "AbortError: A valid external Instance reference no longer exists.",
      "ID3D12Device::CreateCommittedResource failed with CheckOutOfMemoryHRESULT",
      "GL error CONTEXT_LOST_WEBGL",
      "Failed to allocate: out of GPU memory",
    ]) expect(looksLikeGpuLoss(line), line).toBe(true);
    for (const line of ["Epoch 3: loss=0.2", "TypeError: x is not a function", "The data has no column 'y'", "Out of 100 rows, 20 were held out"]) expect(looksLikeGpuLoss(line), line).toBe(false);
  });

  it("halves the batch, never below one", () => {
    expect([smallerBatch(64), smallerBatch(5), smallerBatch(1), smallerBatch(0)]).toEqual([32, 2, 1, 16]);
  });
});
