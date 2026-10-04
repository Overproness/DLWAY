// Where "retry failed work" starts.

import { describe, expect, it } from "vitest";
import { firstUnfinishedStep } from "../../../lib/pipelines/runs/retryPoint";
import type { NodeRun, NodeRunStatus } from "../../../lib/pipelines/types";

const run = (nodeId: string, status: NodeRunStatus): NodeRun => ({ runId: "r", nodeId, resolvedInputHashes: {}, status, attempt: 1, outputCommitRefs: [] });

describe("firstUnfinishedStep", () => {
  const order = ["read", "clean", "train", "report"];

  it("is the first step in execution order that did not finish, whatever order the records are in", () => {
    const nodeRuns = [run("report", "blocked"), run("train", "failed"), run("clean", "succeeded"), run("read", "cached")];
    expect(firstUnfinishedStep(order, nodeRuns)).toBe("train");
  });

  it("counts every way a step can fail to do its work", () => {
    for (const status of ["failed", "interrupted", "needs_reconciliation", "cancelled", "blocked"] as const) {
      expect(firstUnfinishedStep(["a"], [run("a", status)])).toBe("a");
    }
  });

  it("is nothing when every step finished, was reused or was deliberately skipped", () => {
    const nodeRuns = [run("read", "succeeded"), run("clean", "cached"), run("train", "skipped"), run("report", "succeeded")];
    expect(firstUnfinishedStep(order, nodeRuns)).toBeUndefined();
  });

  it("passes over a step with no record, and a step still pending is not a failure", () => {
    expect(firstUnfinishedStep(order, [run("clean", "pending"), run("train", "failed")])).toBe("train");
    expect(firstUnfinishedStep(order, [])).toBeUndefined();
  });
});
