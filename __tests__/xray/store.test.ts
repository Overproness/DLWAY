// A kept run's X-ray (M10): the frames are a file by hash, counted as the run's own, with how many findings they gave.

import { describe, expect, it } from "vitest";
import { memoryBlobs } from "../../lib/repro/capsule/blobs";
import { describeXray, readXrayFrames, storedXrayOf } from "../../lib/xray/store";
import { blobHashesIn } from "../../lib/storage/usage";

const frame = (epoch: number) => ({ kind: "xray", epoch, loss: Number.NaN, layers: {} });

describe("a kept run's X-ray", () => {
  it("keeps the frames, counts the findings and names the file so the storage manager counts it", async () => {
    const blobs = memoryBlobs();
    const stored = await describeXray({ frames: [frame(1), frame(2)], epochs: [{ epoch: 1, loss: 0.5 }, { epoch: 2, loss: Number.NaN }], nodes: [], connections: [], batchSize: 32, rows: null }, blobs);
    expect(stored).toMatchObject({ probes: 2, errors: 1 });
    expect(await readXrayFrames("p", stored, blobs)).toHaveLength(2);
    expect(blobHashesIn(JSON.stringify({ xray: stored }))).toEqual([`sha256-${stored.blob.slice(7)}`]);
    expect(storedXrayOf({ xray: stored })).toEqual(stored);
    expect(storedXrayOf({})).toBeNull();
  });
});
