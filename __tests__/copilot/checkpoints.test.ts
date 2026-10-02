import { describe, it, expect } from "vitest";
import { createCheckpoint, computeRevert, withCheckpointTracking } from "../../lib/copilot/checkpoints";

describe("checkpoints", () => {
  it("records the pre-change content on first mutation only", async () => {
    const files: Record<string, string> = { "a.py": "v1" };
    const checkpoint = createCheckpoint("turn-1");
    const applyChanges = async (changed: Record<string, string>) => {
      Object.assign(files, changed);
    };
    const tracked = withCheckpointTracking(applyChanges, () => files, checkpoint);

    await tracked({ "a.py": "v2" });
    await tracked({ "a.py": "v3" });

    expect(files["a.py"]).toBe("v3");
    expect(checkpoint.snapshots.get("a.py")).toBe("v1"); // captured before the FIRST change, not the second
  });

  it("marks a newly created file for deletion on revert", async () => {
    const files: Record<string, string> = {};
    const checkpoint = createCheckpoint("turn-1");
    const applyChanges = async (changed: Record<string, string>) => {
      Object.assign(files, changed);
    };
    const tracked = withCheckpointTracking(applyChanges, () => files, checkpoint);
    await tracked({ "new.py": "content" });

    const revert = computeRevert(checkpoint);
    expect(revert.deletions).toContain("new.py");
    expect(revert.files["new.py"]).toBeUndefined();
  });

  it("computeRevert restores modified files to their original content", async () => {
    const files: Record<string, string> = { "a.py": "original", "b.py": "unchanged" };
    const checkpoint = createCheckpoint("turn-1");
    const applyChanges = async (changed: Record<string, string>) => {
      Object.assign(files, changed);
    };
    const tracked = withCheckpointTracking(applyChanges, () => files, checkpoint);
    await tracked({ "a.py": "modified" });

    const revert = computeRevert(checkpoint);
    expect(revert.files["a.py"]).toBe("original");
    expect(revert.deletions).toEqual([]);
  });

  it("tracks deletions passed to applyChanges", async () => {
    const files: Record<string, string> = { "a.py": "content" };
    const checkpoint = createCheckpoint("turn-1");
    const applyChanges = async (changed: Record<string, string>, deletions: string[] = []) => {
      Object.assign(files, changed);
      for (const d of deletions) delete files[d];
    };
    const tracked = withCheckpointTracking(applyChanges, () => files, checkpoint);
    await tracked({}, ["a.py"]);

    expect(files["a.py"]).toBeUndefined();
    const revert = computeRevert(checkpoint);
    expect(revert.files["a.py"]).toBe("content");
  });
});
